// The issues module's server side: what api.server.ts and the v1 API run.
import { DateTime, Effect, Option, Schema } from "effect";
import { Blob, Cache, Conflict, Feature, Forbidden, Model, NotFound, Upload } from "spacefn";

import { FreeProjects } from "#infra/env.ts";
import { Attachments } from "#infra/storage.ts";
import { User } from "#modules/users/models.ts";
import { Board } from "#modules/workspaces/features.ts";
import { Member, type Workspace } from "#modules/workspaces/models.ts";
import { manager, membership } from "#modules/workspaces/workspaces.ts";
import Db from "#space/web/db/main.ts";

import type * as Api from "./api.ts";
import { CommentAdded, IssueAssigned, IssueChanged } from "./events.ts";
import { PostWebhook } from "./jobs.ts";
import { Attachment, Comment, Issue, type Priority, Project, type Status } from "./models.ts";
import { parseRef, refOf } from "./refs.ts";

export const PAGE_SIZE = 20;

const Counts = Schema.Struct({ todo: Schema.Number, doing: Schema.Number, done: Schema.Number });

/** A workspace's issue counts, kept five minutes and dropped on each change. */
const countsCache = (workspace: Workspace) =>
	Cache.key(`issue-counts:${workspace.id}`, Counts, { ttl: "5 minutes" });

const NO_ISSUE = (ref: string) => new NotFound({ message: `There's no issue ${ref}` });

const projectsOf = (workspace: Workspace) =>
	Project.query().where(Project.workspaceId.eq(workspace.id)).orderBy(Project.key.asc()).get();

/** The names of the users with these ids. */
const namesOf = (ids: readonly (number | null)[]) =>
	Effect.gen(function* () {
		const wanted = [...new Set(ids.filter((id) => id !== null))];
		if (wanted.length === 0) return new Map<number, string>();
		const users = yield* User.query().where(User.id.in(wanted)).get();
		return new Map(users.map((user) => [user.id, user.name]));
	});

const rows = (issues: readonly Issue[], projects: ReadonlyMap<number, Project>) =>
	Effect.map(namesOf(issues.map((issue) => issue.assigneeId)), (names): Api.IssueRow[] =>
		issues.map((issue) => ({
			ref: refOf(projects.get(issue.projectId)!, issue),
			title: issue.title,
			status: issue.status,
			priority: issue.priority,
			assignee: issue.assigneeId === null ? null : (names.get(issue.assigneeId) ?? null),
			dueOn: issue.dueOn,
		})),
	);

export const projects = (user: User, slug: string) =>
	Effect.gen(function* () {
		const { workspace } = yield* membership(user, slug);
		return yield* Effect.forEach(yield* projectsOf(workspace), (project) =>
			Effect.map(
				Issue.query().where(Issue.projectId.eq(project.id), Issue.status.ne("done")).count(),
				(open) => ({ key: project.key, name: project.name, open }),
			),
		);
	});

/** Opens a project. A free workspace stops at FREE_PROJECTS of them. */
export const createProject = (
	user: User,
	input: { readonly workspace: string; readonly key: string; readonly name: string },
) =>
	Effect.gen(function* () {
		const { workspace } = yield* manager(user, input.workspace);
		const existing = yield* projectsOf(workspace);
		const limit = yield* FreeProjects;
		if (workspace.plan === "free" && existing.length >= limit)
			return yield* new Forbidden({
				message: `The free plan has ${limit} projects. Move to pro for more`,
			});
		if (existing.some((project) => project.key === input.key))
			return yield* new Conflict({ message: `There's a project ${input.key} already` });
		yield* Project.create({
			workspaceId: workspace.id,
			key: input.key,
			name: input.name,
			nextNumber: 1,
		});
	});

export const search = (
	user: User,
	input: {
		readonly workspace: string;
		readonly project?: string | undefined;
		readonly status?: Status | undefined;
		readonly q?: string | undefined;
		readonly page: number;
	},
) =>
	Effect.gen(function* () {
		const { workspace } = yield* membership(user, input.workspace);
		const all = yield* projectsOf(workspace);
		const shown = input.project ? all.filter((project) => project.key === input.project) : all;
		const empty = { issues: [], total: 0, pageSize: PAGE_SIZE };
		if (shown.length === 0) return empty;
		const conditions = [
			Issue.projectId.in(shown.map((project) => project.id)),
			...(input.status ? [Issue.status.eq(input.status)] : []),
			...(input.q?.trim()
				? [Model.or(Issue.title.contains(input.q.trim()), Issue.body.contains(input.q.trim()))]
				: []),
		];
		const total = yield* Issue.query()
			.where(...conditions)
			.count();
		const page = yield* Issue.query()
			.where(...conditions)
			.orderBy(Issue.id.desc())
			.limit(PAGE_SIZE)
			.offset(Math.max(0, input.page - 1) * PAGE_SIZE)
			.get();
		const byId = new Map(all.map((project) => [project.id, project]));
		return { issues: yield* rows(page, byId), total, pageSize: PAGE_SIZE };
	});

/** Counts by status, from the status-counts.sql query, through the cache. */
export const counts = (user: User, slug: string) =>
	Effect.gen(function* () {
		const { workspace } = yield* membership(user, slug);
		return yield* countsCache(workspace).remember(
			Effect.map(Db.statusCounts({ workspaceId: workspace.id }), (found) => {
				const total = (status: Status) => found.find((row) => row.status === status)?.total ?? 0;
				return { todo: total("todo"), doing: total("doing"), done: total("done") };
			}),
		);
	});

/** Every open issue, for the board. Only where the Board Feature is on: the pro plan. */
export const board = (user: User, slug: string) =>
	Effect.gen(function* () {
		const { workspace } = yield* membership(user, slug);
		if (!(yield* Feature.active(Board, workspace)))
			return yield* new Forbidden({ message: "The board is on the pro plan" });
		const all = yield* projectsOf(workspace);
		if (all.length === 0) return [];
		const open = yield* Issue.query()
			.where(Issue.projectId.in(all.map((project) => project.id)), Issue.status.ne("done"))
			.orderBy(Issue.priority.desc())
			.get();
		return yield* rows(open, new Map(all.map((project) => [project.id, project])));
	});

/** The issue `ref` in a workspace the user is in. */
export const issueAt = (user: User, slug: string, ref: string) =>
	Effect.gen(function* () {
		const { workspace, member } = yield* membership(user, slug);
		const parsed = parseRef(ref);
		if (!parsed) return yield* NO_ISSUE(ref);
		const project = yield* Project.query()
			.where(Project.workspaceId.eq(workspace.id), Project.key.eq(parsed.key))
			.first();
		if (Option.isNone(project)) return yield* NO_ISSUE(ref);
		const issue = yield* Issue.query()
			.where(Issue.projectId.eq(project.value.id), Issue.number.eq(parsed.number))
			.first();
		if (Option.isNone(issue)) return yield* NO_ISSUE(ref);
		return { workspace, member, project: project.value, issue: issue.value };
	});

export const find = (user: User, slug: string, ref: string) =>
	Effect.gen(function* () {
		const { workspace, project, issue } = yield* issueAt(user, slug, ref);
		const [row] = yield* rows([issue], new Map([[project.id, project]]));
		const attachments = yield* Attachment.query().where(Attachment.issueId.eq(issue.id)).get();
		return {
			...row!,
			body: issue.body,
			assigneeId: issue.assigneeId,
			attachments: attachments.map((file) => ({
				id: file.id,
				name: file.name,
				size: file.size,
				href: `/w/${workspace.slug}/files/${file.id}`,
			})),
		} satisfies Api.IssueDetail;
	});

/** What happens after any change to an issue: the cache, the live Queries and the webhook. */
const changed = (workspace: Workspace, issue: Issue) =>
	Effect.gen(function* () {
		yield* countsCache(workspace).forget.pipe(Effect.ignore);
		yield* IssueChanged.dispatch({ workspace, issue });
		yield* PostWebhook.dispatch({ issue });
	});

export const create = (
	user: User,
	input: {
		readonly workspace: string;
		readonly project: string;
		readonly title: string;
		readonly body: string;
		readonly priority: Priority;
		readonly dueOn: string | null;
	},
) =>
	Effect.gen(function* () {
		const { workspace } = yield* membership(user, input.workspace);
		const project = yield* Project.query()
			.where(Project.workspaceId.eq(workspace.id), Project.key.eq(input.project))
			.first();
		if (Option.isNone(project))
			return yield* new NotFound({ message: `There's no project ${input.project}` });
		// The number and the issue together, so two at once don't get the same number.
		const issue = yield* Db.transaction(
			Effect.gen(function* () {
				const fresh = yield* Project.findOrFail(project.value.id);
				yield* fresh.update({ nextNumber: fresh.nextNumber + 1 });
				return yield* Issue.create({
					projectId: fresh.id,
					number: fresh.nextNumber,
					title: input.title,
					body: input.body,
					status: "todo",
					priority: input.priority,
					assigneeId: null,
					dueOn: input.dueOn,
				});
			}),
		);
		yield* changed(workspace, issue);
		return { ref: refOf(project.value, issue) };
	});

export const update = (
	user: User,
	input: {
		readonly workspace: string;
		readonly ref: string;
		readonly status?: Status | undefined;
		readonly priority?: Priority | undefined;
		readonly assigneeId?: number | null | undefined;
		readonly dueOn?: string | null | undefined;
	},
) =>
	Effect.gen(function* () {
		const { workspace, issue } = yield* issueAt(user, input.workspace, input.ref);
		const { workspace: _w, ref: _r, ...changes } = input;
		const assignee = changes.assigneeId;
		if (assignee !== undefined && assignee !== null) {
			const member = yield* Member.query()
				.where(Member.workspaceId.eq(workspace.id), Member.userId.eq(assignee))
				.first();
			if (Option.isNone(member))
				return yield* new NotFound({ message: "Issues go to members of the workspace" });
		}
		const defined = Object.fromEntries(
			Object.entries(changes).filter(([, value]) => value !== undefined),
		);
		const updated = yield* issue.update(defined);
		yield* changed(workspace, updated);
		if (assignee !== undefined && assignee !== null && assignee !== issue.assigneeId)
			yield* IssueAssigned.dispatch({ issue: updated, assignee: yield* User.findOrFail(assignee) });
	});

export const comments = (user: User, slug: string, ref: string) =>
	Effect.gen(function* () {
		const { issue } = yield* issueAt(user, slug, ref);
		const all = yield* Comment.query()
			.where(Comment.issueId.eq(issue.id))
			.orderBy(Comment.id.asc())
			.get();
		const names = yield* namesOf(all.map((comment) => comment.userId));
		return all.map((comment) => ({
			id: comment.id,
			author: names.get(comment.userId) ?? "Someone",
			body: comment.body,
			at: DateTime.toEpochMillis(comment.createdAt),
		}));
	});

export const comment = (
	user: User,
	input: { readonly workspace: string; readonly ref: string; readonly body: string },
) =>
	Effect.gen(function* () {
		const { issue } = yield* issueAt(user, input.workspace, input.ref);
		const created = yield* Comment.create({ issueId: issue.id, userId: user.id, body: input.body });
		yield* CommentAdded.dispatch({ comment: created });
	});

/** Stores an uploaded file on an issue, in the attachments Bucket. */
export const attach = (user: User, slug: string, ref: string, file: File) =>
	Effect.gen(function* () {
		const { workspace, issue } = yield* issueAt(user, slug, ref);
		const name = Upload.safeName(file);
		const key = `issues/${issue.id}/${crypto.randomUUID()}-${name}`;
		const type = file.type || "application/octet-stream";
		const bytes = new Uint8Array(yield* Effect.promise(() => file.arrayBuffer()));
		yield* Attachments.put(key, bytes, { contentType: type });
		yield* Attachment.create({ issueId: issue.id, key, name, type, size: file.size });
		yield* changed(workspace, issue);
	});

/** The response for attachment `id`, when it is on an issue of a workspace the user is in. */
export const download = (user: User, slug: string, id: number) =>
	Effect.gen(function* () {
		const { workspace } = yield* membership(user, slug);
		const missing = new NotFound({ message: "There's no such file" });
		const file = yield* Attachment.find(id);
		if (Option.isNone(file)) return yield* missing;
		const issue = yield* Issue.findOrFail(file.value.issueId);
		const project = yield* Project.findOrFail(issue.projectId);
		if (project.workspaceId !== workspace.id) return yield* missing;
		const object = yield* Attachments.get(file.value.key);
		if (Option.isNone(object)) return yield* missing;
		return Blob.download(object.value, { filename: file.value.name, inline: true });
	});
