import { Schema } from "effect";
import { Model } from "spacefn";

import { Main } from "#config/db.ts";

export const Plan = Schema.Literals(["free", "pro"]);
export type Plan = typeof Plan.Type;

export const Role = Schema.Literals(["owner", "admin", "member"]);
export type Role = typeof Role.Type;

/** A team's space: its projects, issues and members. */
export class Workspace extends Model.Class<Workspace>("Workspace")(
	{
		id: Model.Id,
		slug: Schema.String,
		name: Schema.String,
		plan: Plan,
		createdAt: Model.CreatedAt,
		updatedAt: Model.UpdatedAt,
	},
	{ table: "workspaces", db: Main },
) {
	static members = Model.hasMany(() => Member);
}

/** A user in a workspace, with their role there. */
export class Member extends Model.Class<Member>("Member")(
	{
		id: Model.Id,
		workspaceId: Schema.Number,
		userId: Schema.Number,
		role: Role,
		createdAt: Model.CreatedAt,
		updatedAt: Model.UpdatedAt,
	},
	{ table: "members", db: Main },
) {
	static workspace = Model.belongsTo(() => Workspace);
}

/** An email asked to join a workspace, until they accept. */
export class Invite extends Model.Class<Invite>("Invite")(
	{
		id: Model.Id,
		workspaceId: Schema.Number,
		email: Schema.String,
		role: Role,
		acceptedAt: Schema.NullOr(Schema.Number),
		createdAt: Model.CreatedAt,
		updatedAt: Model.UpdatedAt,
	},
	{ table: "invites", db: Main },
) {
	static workspace = Model.belongsTo(() => Workspace);
}

export const WorkspaceFactory = Model.factory(Workspace, {
	definition: (n) => ({ slug: `team-${n}`, name: `Team ${n}`, plan: "free" as const }),
	states: { pro: { plan: "pro" as const } },
});
