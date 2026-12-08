/**
 * Roles: names such as `admin` kept in a user's `roles` column. A Role grants
 * nothing by itself; `access` asks for one with `Role.has`, and Policy rules
 * read a user's with `Role.of`. Browser-safe, so an `api.ts`'s `access` may
 * use it too.
 */
import { Effect } from "effect";

import type { Check, Role as RoleName, User } from "../ui/access.ts";

/** A Role the App declared, from `Register`'s `roles`. */
export type Role = RoleName;

/** The Roles in `user`'s `roles` column. */
const of = (user: User): readonly Role[] => {
	const roles = (user as { readonly roles?: unknown }).roles;
	return Array.isArray(roles) ? (roles as Role[]) : [];
};

/**
 * `access` for a signed-in user who has `role`. Nobody signed in is a 401;
 * a user without it, a 403.
 *
 * ```ts
 * export default Command.make({ access: Role.has("admin"), ... })
 * ```
 */
const has = (role: Role): { readonly authenticated: Check<User, unknown> } => ({
	authenticated: ({ user }) => Effect.succeed(of(user).includes(role)),
});

/**
 * Roles, typed from `Register`'s `roles`:
 *
 * ```ts
 * access: Role.has("admin"),
 * update: ({ user, model }) => model.authorId === user.id || Role.of(user).includes("editor"),
 * ```
 */
export const Role = { has, of } as const;
