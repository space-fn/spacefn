import { Schema } from "effect";
import { Model } from "spacefn";

import { Main } from "#config/db.ts";

export const Status = Schema.Literals(["todo", "doing", "done"]);
export type Status = typeof Status.Type;

/** 0 none, 1 low, 2 medium, 3 high. */
export const Priority = Schema.Literals([0, 1, 2, 3]);
export type Priority = typeof Priority.Type;

/** A workspace's project: its issues are numbered KEY-1, KEY-2, ... */
export class Project extends Model.Class<Project>("Project")(
	{
		id: Model.Id,
		workspaceId: Schema.Number,
		key: Schema.String,
		name: Schema.String,
		nextNumber: Schema.Number,
		createdAt: Model.CreatedAt,
		updatedAt: Model.UpdatedAt,
	},
	{ table: "projects", db: Main },
) {
	static issues = Model.hasMany(() => Issue);
}

export class Issue extends Model.Class<Issue>("Issue")(
	{
		id: Model.Id,
		projectId: Schema.Number,
		number: Schema.Number,
		title: Schema.String,
		body: Schema.String,
		status: Status,
		priority: Priority,
		assigneeId: Schema.NullOr(Schema.Number),
		// YYYY-MM-DD
		dueOn: Schema.NullOr(Schema.String),
		createdAt: Model.CreatedAt,
		updatedAt: Model.UpdatedAt,
	},
	{ table: "issues", db: Main },
) {
	static project = Model.belongsTo(() => Project);
	static comments = Model.hasMany(() => Comment);
	static attachments = Model.hasMany(() => Attachment);
}

export class Comment extends Model.Class<Comment>("Comment")(
	{
		id: Model.Id,
		issueId: Schema.Number,
		userId: Schema.Number,
		body: Schema.String,
		createdAt: Model.CreatedAt,
		updatedAt: Model.UpdatedAt,
	},
	{ table: "comments", db: Main },
) {}

/** A file on an issue, kept in the attachments Bucket under `key`. */
export class Attachment extends Model.Class<Attachment>("Attachment")(
	{
		id: Model.Id,
		issueId: Schema.Number,
		key: Schema.String,
		name: Schema.String,
		type: Schema.String,
		size: Schema.Number,
		createdAt: Model.CreatedAt,
		updatedAt: Model.UpdatedAt,
	},
	{ table: "attachments", db: Main },
) {}

// What an API token may do, as Auth.can checks it.
declare module "spacefn/ui" {
	interface Register {
		abilities: "issues:read" | "issues:write";
	}
}
