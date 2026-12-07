// The workspaces module's server side: what api.server.ts, the issues module and the
// admin App run.
import { Effect, Option } from "effect";
import { BadRequest, Conflict, Feature, Forbidden, Kv, NotFound, SignedToken } from "spacefn";

import { AuthSecret } from "#infra/auth.ts";
import { User } from "#modules/users/models.ts";
import Db from "#space/web/db/main.ts";

import type * as Api from "./api.ts";
import { MemberJoined, PlanChanged } from "./events.ts";
import { Board } from "./features.ts";
import { INVITE, inviteSubject, SendInvite } from "./jobs.ts";
import { Invite, Member, type Plan, type Role, Workspace } from "./models.ts";

const normalize = (email: string) => email.trim().toLowerCase();

const view = (workspace: Workspace, role: Role): Api.WorkspaceView => ({
	slug: workspace.slug,
	name: workspace.name,
	plan: workspace.plan,
	role,
});

const MISSING = () => new NotFound({ message: "There's no such workspace" });

/**
 * The workspace at `slug` and the user's membership in it. A workspace they
 * aren't in is NotFound, as one that isn't there.
 */
export const membership = (user: User, slug: string) =>
	Effect.gen(function* () {
		const workspace = yield* Workspace.query().where(Workspace.slug.eq(slug)).first();
		if (Option.isNone(workspace)) return yield* MISSING();
		const member = yield* Member.query()
			.where(Member.workspaceId.eq(workspace.value.id), Member.userId.eq(user.id))
			.first();
		if (Option.isNone(member)) return yield* MISSING();
		return { workspace: workspace.value, member: member.value };
	});

/** As {@link membership}, and Forbidden unless their role is one of `roles`. */
export const manager = (user: User, slug: string, roles: readonly Role[] = ["owner", "admin"]) =>
	Effect.flatMap(membership(user, slug), (found) =>
		roles.includes(found.member.role)
			? Effect.succeed(found)
			: Effect.fail(new Forbidden({ message: `Only ${roles.join(" and ")}s can do that` })),
	);

// The workspace a user opened last, which their list puts first. A hint, so a Kv
// failure only loses it.
const lastOpened = (user: User) => `workspaces:last:${user.id}`;

export const list = (user: User) =>
	Effect.gen(function* () {
		const last = yield* Kv.get(lastOpened(user)).pipe(
			Effect.orElseSucceed(() => Option.none<string>()),
		);
		const members = yield* Member.query()
			.where(Member.userId.eq(user.id))
			.with(Member.workspace)
			.get();
		return members
			.flatMap((member) =>
				Option.match(member.workspace, {
					onNone: () => [],
					onSome: (workspace) => [view(workspace, member.role)],
				}),
			)
			.sort(
				(a, b) =>
					Number(Option.contains(last, b.slug)) - Number(Option.contains(last, a.slug)) ||
					a.name.localeCompare(b.name),
			);
	});

export const find = (user: User, slug: string) =>
	Effect.gen(function* () {
		const { workspace, member } = yield* membership(user, slug);
		yield* Kv.set(lastOpened(user), slug, { ttl: "30 days" }).pipe(Effect.ignore);
		return view(workspace, member.role);
	});

/** Opens a workspace with `user` as its owner, in one transaction. */
export const create = (user: User, input: { readonly slug: string; readonly name: string }) =>
	Effect.gen(function* () {
		const taken = () => new Conflict({ message: `There's a workspace at ${input.slug} already` });
		if (Option.isSome(yield* Workspace.query().where(Workspace.slug.eq(input.slug)).first()))
			return yield* taken();
		return yield* Db.transaction(
			Effect.gen(function* () {
				const workspace = yield* Workspace.create({ ...input, plan: "free" });
				yield* Member.create({ workspaceId: workspace.id, userId: user.id, role: "owner" });
				return workspace;
			}),
		).pipe(
			Effect.catchIf(
				(error) => "reason" in error && error.reason._tag === "UniqueViolation",
				() => Effect.fail(taken()),
			),
		);
	});

export const members = (user: User, slug: string) =>
	Effect.gen(function* () {
		const { workspace } = yield* membership(user, slug);
		const rows = yield* Member.query().where(Member.workspaceId.eq(workspace.id)).get();
		const users = yield* User.query()
			.where(User.id.in(rows.map((row) => row.userId)))
			.get();
		const byId = new Map(users.map((u) => [u.id, u]));
		const invites = yield* Invite.query()
			.where(Invite.workspaceId.eq(workspace.id), Invite.acceptedAt.isNull())
			.orderBy(Invite.id.asc())
			.get();
		return {
			members: rows.flatMap((row) => {
				const found = byId.get(row.userId);
				return found
					? [{ userId: row.userId, name: found.name, email: found.email, role: row.role }]
					: [];
			}),
			invites: invites.map(({ id, email, role }) => ({ id, email, role })),
		};
	});

export const invite = (
	user: User,
	input: { readonly workspace: string; readonly email: string; readonly role: "admin" | "member" },
) =>
	Effect.gen(function* () {
		const { workspace } = yield* manager(user, input.workspace);
		const email = normalize(input.email);
		const pending = yield* Invite.query()
			.where(
				Invite.workspaceId.eq(workspace.id),
				Invite.email.eq(email),
				Invite.acceptedAt.isNull(),
			)
			.first();
		if (Option.isSome(pending))
			return yield* new Conflict({ message: `${email} has an invite already` });
		yield* Db.transaction(
			Effect.gen(function* () {
				const row = yield* Invite.create({
					workspaceId: workspace.id,
					email,
					role: input.role,
					acceptedAt: null,
				});
				// Sent once the transaction commits.
				yield* SendInvite.dispatch({ invite: row });
			}),
		);
	});

const EXPIRED = () =>
	new BadRequest({ message: "This invite expired or was used already. Ask for a new one" });

/**
 * Joins the workspace of an invite link. The link names the invite and the
 * email it was sent to, and only a user with that email accepts it.
 */
export const accept = (user: User, token: string) =>
	Effect.gen(function* () {
		const claims = yield* SignedToken.verify(token, yield* AuthSecret, INVITE).pipe(
			Effect.catchTag("InvalidToken", () => Effect.fail(EXPIRED())),
		);
		const [id] = claims.subject.split(".");
		const found = yield* Invite.find(Number(id));
		if (Option.isNone(found) || claims.subject !== inviteSubject(found.value))
			return yield* EXPIRED();
		const row = found.value;
		if (row.email !== normalize(user.email))
			return yield* new BadRequest({
				message: `This invite is for ${row.email}: sign in with that email to accept it`,
			});
		const workspace = yield* Workspace.findOrFail(row.workspaceId);
		const already = yield* Member.query()
			.where(Member.workspaceId.eq(workspace.id), Member.userId.eq(user.id))
			.first();
		if (row.acceptedAt !== null && Option.isNone(already)) return yield* EXPIRED();
		if (Option.isNone(already))
			yield* Db.transaction(
				Effect.gen(function* () {
					yield* Member.create({ workspaceId: workspace.id, userId: user.id, role: row.role });
					yield* row.update({ acceptedAt: Date.now() });
				}),
			);
		yield* MemberJoined.dispatch({ workspace, user });
		return { workspace: workspace.slug };
	});

export const remove = (
	user: User,
	input: { readonly workspace: string; readonly userId: number },
) =>
	Effect.gen(function* () {
		const { workspace } = yield* manager(user, input.workspace);
		const member = yield* Member.query()
			.where(Member.workspaceId.eq(workspace.id), Member.userId.eq(input.userId))
			.first();
		if (Option.isNone(member)) return yield* new NotFound({ message: "Not a member" });
		if (member.value.role === "owner")
			return yield* new Forbidden({ message: "The owner can't be removed" });
		yield* member.value.delete();
	});

/** Moves a workspace to `plan`. Shared by the ChangePlan Command, the admin App and the console. */
export const setPlan = (workspace: Workspace, plan: Plan) =>
	Effect.gen(function* () {
		if (workspace.plan === plan) return workspace;
		const updated = yield* workspace.update({ plan });
		// The board was decided for the old plan: let it decide again.
		yield* Feature.forget(Board, updated);
		yield* PlanChanged.dispatch({ workspace: updated, plan });
		return updated;
	});

export const changePlan = (
	user: User,
	input: { readonly workspace: string; readonly plan: Plan },
) =>
	Effect.gen(function* () {
		const { workspace } = yield* manager(user, input.workspace, ["owner"]);
		yield* setPlan(workspace, input.plan);
	});

/** Every workspace with its member count, for the admin App: no user, so no membership check. */
export const overview = Effect.gen(function* () {
	const workspaces = yield* Workspace.query().orderBy(Workspace.columns.name.asc()).get();
	const members = yield* Member.query().get();
	const counts = new Map<number, number>();
	for (const member of members)
		counts.set(member.workspaceId, (counts.get(member.workspaceId) ?? 0) + 1);
	return workspaces.map(({ id, name, slug, plan }) => ({
		name,
		slug,
		plan,
		members: counts.get(id) ?? 0,
	}));
});
