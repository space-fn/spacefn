import { describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit } from "effect";
import { Auth, Http } from "spacefn";
import { testApp } from "spacefn/testing";

import { Web } from "#infra/app.ts";
import { User } from "#modules/users/models.ts";
import {
	AcceptInvite,
	ChangePlan,
	CreateWorkspace,
	FindWorkspace,
	InviteMember,
	ListMembers,
	ListWorkspaces,
} from "#modules/workspaces/api.ts";
import { InviteMail, ReceiptMail } from "#modules/workspaces/mail.ts";

import {
	AddComment,
	CreateIssue,
	CreateProject,
	FindIssue,
	IssueCounts,
	ListBoard,
	ListComments,
	SearchIssues,
	UpdateIssue,
} from "./api.ts";
import { IssueChanged } from "./events.ts";
import { NotifyAssignee, PostWebhook } from "./jobs.ts";
import { AssignedMail } from "./mail.ts";

const env = {
	AUTH_SECRET: "a-test-secret-that-is-long-enough!",
	APP_URL: "http://app.test",
	FREE_PROJECTS: "1",
	ISSUE_WEBHOOK_URL: "https://hooks.test/issues",
};

const failure = (exit: Exit.Exit<unknown, unknown>) =>
	Exit.isFailure(exit) ? (Cause.squash(exit.cause) as { readonly _tag: string })._tag : undefined;

const value = <A, E>(exit: Exit.Exit<A, E>): A => {
	if (Exit.isFailure(exit)) throw new Error(Cause.pretty(exit.cause));
	return exit.value;
};

/** Ada owns the "acme" workspace; Bob is signed up but not in it. */
const setup = (http = Http.fake({ "POST hooks.test/*": Http.json({ ok: true }) })) =>
	Effect.gen(function* () {
		const app = yield* testApp(Web, { env, http });
		const person = (name: string) =>
			app.run(
				User.create({
					email: `${name.toLowerCase()}@example.com`,
					name,
					password: "not a hash",
					email_verified_at: Date.now(),
				}),
			);
		const adaUser = yield* person("Ada");
		const ada = app.actingAs(adaUser);
		const bobUser = yield* person("Bob");
		const bob = app.actingAs(bobUser);
		value(yield* ada.rpc(CreateWorkspace, { slug: "acme", name: "Acme" }));
		return { app, ada, adaUser, bob, bobUser };
	});

describe("workspaces", () => {
	it.effect("invites by mail, and the invited email joins", () =>
		Effect.gen(function* () {
			const { app, ada, bob } = yield* setup();
			expect(failure(yield* bob.rpc(ListMembers, { workspace: "acme" }))).toBe("NotFound");
			value(
				yield* ada.rpc(InviteMember, {
					workspace: "acme",
					email: "Bob@example.com",
					role: "member",
				}),
			);
			expect(
				failure(
					yield* ada.rpc(InviteMember, {
						workspace: "acme",
						email: "bob@example.com",
						role: "member",
					}),
				),
			).toBe("Conflict");

			const [mail] = app.mail.sent(InviteMail);
			const token = /\/invite\/([^"\s]+)/.exec(mail!.text ?? mail!.html)![1]!;
			expect(failure(yield* ada.rpc(AcceptInvite, { token }))).toBe("BadRequest");
			expect(value(yield* bob.rpc(AcceptInvite, { token }))).toEqual({ workspace: "acme" });
			const { members, invites } = value(yield* bob.rpc(ListMembers, { workspace: "acme" }));
			expect(members.map((member) => [member.name, member.role])).toEqual([
				["Ada", "owner"],
				["Bob", "member"],
			]);
			expect(invites).toEqual([]);
			expect(failure(yield* bob.rpc(ChangePlan, { workspace: "acme", plan: "pro" }))).toBe(
				"Forbidden",
			);
		}),
	);

	it.effect("lists the workspace opened last first", () =>
		Effect.gen(function* () {
			const { ada } = yield* setup();
			value(yield* ada.rpc(CreateWorkspace, { slug: "zeta", name: "Zeta" }));
			const slugs = Effect.map(ada.rpc(ListWorkspaces, {}), (exit) =>
				value(exit).map((workspace) => workspace.slug),
			);
			expect(yield* slugs).toEqual(["acme", "zeta"]);
			value(yield* ada.rpc(FindWorkspace, { workspace: "zeta" }));
			expect(yield* slugs).toEqual(["zeta", "acme"]);
		}),
	);

	it.effect("keeps the free plan to FREE_PROJECTS projects, and the board to pro", () =>
		Effect.gen(function* () {
			const { app, ada } = yield* setup();
			value(yield* ada.rpc(CreateProject, { workspace: "acme", key: "WEB", name: "Website" }));
			const second = yield* ada.rpc(CreateProject, { workspace: "acme", key: "API", name: "API" });
			expect(failure(second)).toBe("Forbidden");
			expect(failure(yield* ada.rpc(ListBoard, { workspace: "acme" }))).toBe("Forbidden");

			value(yield* ada.rpc(ChangePlan, { workspace: "acme", plan: "pro" }));
			expect(app.mail.sent(ReceiptMail)).toHaveLength(1);
			value(yield* ada.rpc(CreateProject, { workspace: "acme", key: "API", name: "API" }));
			expect(value(yield* ada.rpc(ListBoard, { workspace: "acme" }))).toEqual([]);
		}),
	);
});

describe("issues", () => {
	it.effect("numbers, finds, searches, assigns and counts issues", () =>
		Effect.gen(function* () {
			const { app, ada, bob, bobUser } = yield* setup();
			value(yield* ada.rpc(CreateProject, { workspace: "acme", key: "WEB", name: "Website" }));
			const issue = {
				workspace: "acme",
				project: "WEB",
				body: "",
				priority: 2,
				dueOn: null,
			} as const;
			expect(value(yield* ada.rpc(CreateIssue, { ...issue, title: "Fix 50% discount" }))).toEqual({
				ref: "WEB-1",
			});
			expect(value(yield* ada.rpc(CreateIssue, { ...issue, title: "Dark mode" }))).toEqual({
				ref: "WEB-2",
			});
			expect(failure(yield* bob.rpc(FindIssue, { workspace: "acme", ref: "WEB-1" }))).toBe(
				"NotFound",
			);

			const found = yield* ada.rpc(SearchIssues, { workspace: "acme", q: "50%", page: 1 });
			expect(value(found).issues.map((row) => row.ref)).toEqual(["WEB-1"]);
			expect(value(found).total).toBe(1);

			expect(value(yield* ada.rpc(IssueCounts, { workspace: "acme" }))).toEqual({
				todo: 2,
				doing: 0,
				done: 0,
			});
			value(yield* ada.rpc(UpdateIssue, { workspace: "acme", ref: "WEB-2", status: "done" }));
			// The change dropped the cached counts.
			expect(value(yield* ada.rpc(IssueCounts, { workspace: "acme" }))).toEqual({
				todo: 1,
				doing: 0,
				done: 1,
			});

			// Bob isn't a member: an issue doesn't go to him.
			const outsider = yield* ada.rpc(UpdateIssue, {
				workspace: "acme",
				ref: "WEB-1",
				assigneeId: bobUser.id,
			});
			expect(failure(outsider)).toBe("NotFound");

			expect(app.events.dispatched(IssueChanged)).toHaveLength(3);
			expect(app.jobs.dispatched(PostWebhook).map((job) => job.outcome)).toEqual([
				"done",
				"done",
				"done",
			]);
			app.http.assertSent((request) => request.url.hostname === "hooks.test");
			expect(app.jobs.dispatched(NotifyAssignee)).toEqual([]);
			expect(app.mail.sent(AssignedMail)).toEqual([]);
		}),
	);

	it.effect("mails the assignee", () =>
		Effect.gen(function* () {
			const { app, ada, bob } = yield* setup();
			value(
				yield* ada.rpc(InviteMember, {
					workspace: "acme",
					email: "bob@example.com",
					role: "member",
				}),
			);
			const token = /\/invite\/([^"\s]+)/.exec(app.mail.sent(InviteMail)[0]!.text!)![1]!;
			value(yield* bob.rpc(AcceptInvite, { token }));
			value(yield* ada.rpc(CreateProject, { workspace: "acme", key: "WEB", name: "Website" }));
			yield* ada.rpc(CreateIssue, {
				workspace: "acme",
				project: "WEB",
				title: "Logo",
				body: "",
				priority: 0,
				dueOn: "2027-01-31",
			});
			const bobId = value(yield* ada.rpc(ListMembers, { workspace: "acme" })).members[1]!.userId;
			value(yield* ada.rpc(UpdateIssue, { workspace: "acme", ref: "WEB-1", assigneeId: bobId }));
			expect(app.mail.sent(AssignedMail)).toMatchObject([
				{ to: ["bob@example.com"], subject: "WEB-1: Logo" },
			]);
			expect(value(yield* bob.rpc(FindIssue, { workspace: "acme", ref: "WEB-1" }))).toMatchObject({
				assignee: "Bob",
				dueOn: "2027-01-31",
			});

			value(yield* bob.rpc(AddComment, { workspace: "acme", ref: "WEB-1", body: "On it" }));
			expect(
				value(yield* ada.rpc(ListComments, { workspace: "acme", ref: "WEB-1" })),
			).toMatchObject([{ author: "Bob", body: "On it" }]);
		}),
	);

	it.effect("tries the webhook again when it fails", () =>
		Effect.gen(function* () {
			const { app, ada } = yield* setup(Http.fake({ "POST hooks.test/*": Http.status(503) }));
			value(yield* ada.rpc(CreateProject, { workspace: "acme", key: "WEB", name: "Website" }));
			value(
				yield* ada.rpc(CreateIssue, {
					workspace: "acme",
					project: "WEB",
					title: "Down",
					body: "",
					priority: 0,
					dueOn: null,
				}),
			);
			expect(app.jobs.dispatched(PostWebhook).map((job) => job.outcome)).not.toEqual(["done"]);
		}),
	);

	it.effect("keeps files on an issue, for members only", () =>
		Effect.gen(function* () {
			const { ada, bob } = yield* setup();
			value(yield* ada.rpc(CreateProject, { workspace: "acme", key: "WEB", name: "Website" }));
			value(
				yield* ada.rpc(CreateIssue, {
					workspace: "acme",
					project: "WEB",
					title: "Logo",
					body: "",
					priority: 0,
					dueOn: null,
				}),
			);
			const form = new FormData();
			form.append("file", new File(["hello"], "../notes.txt", { type: "text/plain" }));
			const posted = yield* ada.fetch("/w/acme/issues/WEB-1/files", {
				method: "POST",
				body: form,
			});
			expect([posted.status, posted.headers.get("location")]).toEqual([
				303,
				"/w/acme/issues/WEB-1",
			]);
			const [file] = value(
				yield* ada.rpc(FindIssue, { workspace: "acme", ref: "WEB-1" }),
			).attachments;
			expect(file).toMatchObject({ name: "notes.txt", size: 5 });

			const got = yield* ada.fetch(file!.href);
			expect(got.headers.get("content-disposition")).toContain("inline");
			expect(yield* Effect.promise(() => got.text())).toBe("hello");
			expect((yield* bob.fetch(file!.href)).status).toBe(404);
		}),
	);

	it.effect("answers the API for a token that may", () =>
		Effect.gen(function* () {
			const { app, ada, adaUser, bobUser } = yield* setup();
			value(yield* ada.rpc(CreateProject, { workspace: "acme", key: "WEB", name: "Website" }));
			const reader = yield* app.run(
				Auth.token({ user: adaUser, name: "ci", abilities: ["issues:read"] }),
			);
			const outsider = yield* app.run(
				Auth.token({ user: bobUser, name: "ci", abilities: ["issues:read", "issues:write"] }),
			);
			const call = (token: string | null, init: RequestInit = {}) =>
				app.fetch("/api/v1/w/acme/issues", {
					...init,
					headers: {
						"content-type": "application/json",
						...(token === null ? {} : { authorization: `Bearer ${token}` }),
					},
				});
			const post = { method: "POST", body: JSON.stringify({ project: "WEB", title: "From CI" }) };

			expect((yield* call(null)).status).toBe(401);
			expect((yield* call(reader, post)).status).toBe(403);
			expect((yield* call(outsider)).status).toBe(404);
			value(
				yield* ada.rpc(CreateIssue, {
					workspace: "acme",
					project: "WEB",
					title: "Logo",
					body: "",
					priority: 0,
					dueOn: null,
				}),
			);
			const listed = yield* call(reader);
			expect(listed.status).toBe(200);
			const body = (yield* Effect.promise(() => listed.json())) as { issues: { ref: string }[] };
			expect(body.issues.map((issue) => issue.ref)).toEqual(["WEB-1"]);
		}),
	);
});
