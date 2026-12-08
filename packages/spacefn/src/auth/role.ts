/**
 * Roles: names such as `admin` kept in a user's `roles` column. A Role grants
 * nothing by itself; Policy rules and Checks ask for one with `Role.has`.
 * Browser-safe, so an `api.ts`'s `access` may use it too.
 */
import type { Role as RoleName, User } from "../ui/access.ts";

/** A Role the App declared, from `Register`'s `roles`. */
export type Role = RoleName;

/** Whether `user` has `role` in their `roles` column. */
const has = (user: User, role: Role): boolean => {
	const roles = (user as { readonly roles?: unknown }).roles;
	return Array.isArray(roles) && roles.includes(role);
};

/**
 * Asks for a user's Role, typed from `Register`'s `roles`:
 *
 * ```ts
 * update: ({ user, model }) => model.authorId === user.id || Role.has(user, "editor"),
 * ```
 */
export const Role = { has } as const;
