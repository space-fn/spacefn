// The workspaces' Queries and Commands, as the pages see them. The browser imports this
// file too, so it only declares them: api.server.ts beside it implements them.
import { Schema } from "effect";
import { BadRequest, Conflict, Forbidden, NotFound } from "spacefn/errors";
import { Command, Query } from "spacefn/ui";

/** A workspace's address, `/w/<slug>`. */
export const Slug = Schema.String.pipe(
	Schema.check(
		Schema.isPattern(/^[a-z0-9][a-z0-9-]{1,30}$/, {
			message: "Lowercase letters, digits and dashes, 2 to 31 of them",
		}),
	),
);

export const PlanName = Schema.Literals(["free", "pro"]);
export const RoleName = Schema.Literals(["owner", "admin", "member"]);

/** A workspace as one of its members sees it: with their role there. */
export const WorkspaceView = Schema.Struct({
	slug: Schema.String,
	name: Schema.String,
	plan: PlanName,
	role: RoleName,
});
export type WorkspaceView = typeof WorkspaceView.Type;

export const MemberView = Schema.Struct({
	userId: Schema.Number,
	name: Schema.String,
	email: Schema.String,
	role: RoleName,
});
export type MemberView = typeof MemberView.Type;

export const InviteView = Schema.Struct({
	id: Schema.Number,
	email: Schema.String,
	role: RoleName,
});

/** The signed-in user's workspaces. */
export const ListWorkspaces = Query.make("ListWorkspaces", {
	success: Schema.Array(WorkspaceView),
	access: "authenticated",
	staleTime: "1 minute",
});

/**
 * The workspace at `/w/:workspace`, if the user is a member: a workspace they
 * aren't in is NotFound, so its address doesn't say it exists.
 */
export const FindWorkspace = Query.make("FindWorkspace", {
	payload: { workspace: Schema.String },
	success: WorkspaceView,
	errors: [NotFound],
	access: "authenticated",
	staleTime: "1 minute",
});

/** Opens a workspace, with the user as its owner. A taken address is a Conflict. */
export const CreateWorkspace = Command.make("CreateWorkspace", {
	payload: { slug: Slug, name: Schema.NonEmptyString },
	errors: [Conflict],
	access: "authenticated",
	invalidates: () => [ListWorkspaces],
});

export const ListMembers = Query.make("ListMembers", {
	payload: { workspace: Schema.String },
	success: Schema.Struct({ members: Schema.Array(MemberView), invites: Schema.Array(InviteView) }),
	errors: [NotFound],
	access: "authenticated",
	refreshOn: ["MemberJoined"],
});

/** Mails an invite to join. Only owners and admins invite; nobody is invited as owner. */
export const InviteMember = Command.make("InviteMember", {
	payload: {
		workspace: Schema.String,
		email: Schema.String.pipe(
			Schema.check(Schema.isPattern(/^[^\s@]+@[^\s@]+$/, { message: "Enter an email address" })),
		),
		role: Schema.Literals(["admin", "member"]),
	},
	errors: [NotFound, Forbidden, Conflict],
	access: "authenticated",
	invalidates: ({ workspace }) => [ListMembers.entry({ workspace })],
});

/** Joins the workspace an invite link names, as the signed-in user. */
export const AcceptInvite = Command.make("AcceptInvite", {
	payload: { token: Schema.String },
	success: Schema.Struct({ workspace: Schema.String }),
	errors: [BadRequest],
	access: "authenticated",
	invalidates: () => [ListWorkspaces],
});

/** Takes a member out. The owner can't be removed, and only owners and admins remove. */
export const RemoveMember = Command.make("RemoveMember", {
	payload: { workspace: Schema.String, userId: Schema.Number },
	errors: [NotFound, Forbidden],
	access: "authenticated",
	invalidates: ({ workspace }) => [ListMembers.entry({ workspace })],
});

/** The billing stub: moves the workspace to a plan, and mails the owner a receipt. Owners only. */
export const ChangePlan = Command.make("ChangePlan", {
	payload: { workspace: Schema.String, plan: PlanName },
	errors: [NotFound, Forbidden],
	access: "authenticated",
	invalidates: ({ workspace }) => [FindWorkspace.entry({ workspace }), ListWorkspaces],
});
