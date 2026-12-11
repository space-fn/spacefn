import { DateTime, Effect, Option } from "effect";
import { HttpBody } from "effect/http";
import { Http, Job, Mail, Model } from "spacefn";

import { AppUrl } from "#config/auth.ts";
import { IssueWebhook } from "#config/env.ts";
import { Emails, Work } from "#config/queue.ts";
import { User } from "#modules/users/models.ts";
import { Workspace } from "#modules/workspaces/models.ts";

import { AssignedMail, DigestMail } from "./mail.ts";
import { Issue, Project } from "./models.ts";
import { refOf } from "./refs.ts";

/** Mails the assignee. It listens to IssueAssigned, so it takes its fields. */
export class NotifyAssignee extends Job.Class<NotifyAssignee>("NotifyAssignee")(
	{ issue: Model.ref(Issue), assignee: Model.ref(User) },
	{ queue: Emails, tries: 5, backoff: ["10 seconds", "1 minute"] },
	({ issue, assignee }) =>
		Effect.gen(function* () {
			// Reassigned before this ran: the new assignee gets their own mail.
			if (issue.assigneeId !== assignee.id) return;
			const project = yield* Project.findOrFail(issue.projectId);
			const workspace = yield* Workspace.findOrFail(project.workspaceId);
			const ref = refOf(project, issue);
			yield* Mail.send(
				new AssignedMail({
					ref,
					title: issue.title,
					link: `${yield* AppUrl}/w/${workspace.slug}/issues/${ref}`,
				}),
				{
					to: assignee.email,
					idempotencyKey: `assigned/${issue.id}/${assignee.id}/${DateTime.toEpochMillis(issue.updatedAt)}`,
				},
			);
		}),
) {}

/**
 * POSTs the issue to ISSUE_WEBHOOK_URL. A failed POST throws, so the Job is
 * tried again later: four times, further apart each time.
 */
export class PostWebhook extends Job.Class<PostWebhook>("PostWebhook")(
	{ issue: Model.ref(Issue) },
	{ queue: Work, tries: 4, backoff: ["5 seconds", "30 seconds", "5 minutes"] },
	({ issue }) =>
		Effect.gen(function* () {
			const url = yield* IssueWebhook;
			if (url === undefined) return;
			const project = yield* Project.findOrFail(issue.projectId);
			const client = yield* Http.client({ breaker: { failures: 5, reset: "1 minute" } });
			const body = { ref: refOf(project, issue), title: issue.title, status: issue.status };
			const response = yield* client.post(url, { body: HttpBody.jsonUnsafe(body) });
			if (response.status >= 300)
				return yield* Effect.die(new Error(`The webhook answered ${response.status}`));
		}).pipe(Effect.scoped),
) {}

/** Mails each user the open issues assigned to them, from the morning schedule. */
export class SendDigests extends Job.Class<SendDigests>("SendDigests")(
	{},
	{ queue: Emails, tries: 2 },
	(_, run) =>
		Effect.gen(function* () {
			const open = yield* Issue.query()
				.where(Issue.assigneeId.isNotNull(), Issue.status.ne("done"))
				.with(Issue.project)
				.get();
			const byUser = new Map<number, string[]>();
			for (const issue of open) {
				const project = Option.getOrUndefined(issue.project);
				if (!project || issue.assigneeId === null) continue;
				const lines = byUser.get(issue.assigneeId) ?? [];
				lines.push(`${refOf(project, issue)} ${issue.title}`);
				byUser.set(issue.assigneeId, lines);
			}
			for (const [userId, lines] of byUser) {
				const user = yield* User.find(userId);
				if (Option.isNone(user)) continue;
				yield* Mail.send(new DigestMail({ lines }), {
					to: user.value.email,
					idempotencyKey: `digest/${userId}/${run.id}`,
				});
			}
		}),
) {}
