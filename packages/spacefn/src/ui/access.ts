/**
 * Who may call a Query, Command, Page or Endpoint. Browser-safe: `api.ts`
 * files declare it, and the server checks it.
 */
import type { Effect } from "effect";

/**
 * Augment to type the signed-in user everywhere `access` sees it:
 *
 * ```ts
 * declare module "spacefn/ui" {
 *   interface Register { user: User }
 * }
 * ```
 */
// oxlint-disable-next-line no-empty-interface
export interface Register {}

/** The signed-in user's type, from {@link Register}; `object` until it is registered. */
export type User = Register extends { readonly user: infer U } ? U : object;

/**
 * What an API token may do, from {@link Register}'s `abilities`; `never` until
 * they are registered, so no ability can be named before it is declared:
 *
 * ```ts
 * declare module "spacefn/ui" {
 *   interface Register { abilities: "orders:read" | "orders:write" }
 * }
 * ```
 */
export type Ability = Register extends { readonly abilities: infer A extends string } ? A : never;

/**
 * A user's Role, from {@link Register}'s `roles`; `never` until they are
 * registered, so no Role can be named before it is declared:
 *
 * ```ts
 * declare module "spacefn/ui" {
 *   interface Register { roles: "admin" | "editor" }
 * }
 * ```
 */
export type Role = Register extends { readonly roles: infer R extends string } ? R : never;

/**
 * The tag of an Event the project declares, from {@link Register}'s `events`,
 * which codegen writes into `.space/register.d.ts`; `never` until it does.
 */
export type EventTag = Register extends { readonly events: infer E extends string } ? E : never;

/**
 * A folder of the project's `modules/`, from {@link Register}'s `modules`,
 * which codegen writes into `.space/register.d.ts`; `never` until it does.
 */
export type ModuleName = Register extends { readonly modules: infer M extends string } ? M : never;

/**
 * A Check: decides from the user and the input whether a call goes ahead.
 * `Policy.make(...).can(...)` makes one from a Policy's rule; a check that
 * isn't about a Model is a plain function.
 */
export type Check<U, Input, Params = unknown> = (input: {
	readonly user: U;
	readonly payload: Input;
	/** On a Page or Endpoint, the path's params as loaded, a Query param's record and all; nothing elsewhere. */
	readonly params: Params;
}) => Effect.Effect<boolean, unknown, any>;

/**
 * Who may call a Query, Command, Page or Endpoint:
 *
 * - `"anyone"`;
 * - `"authenticated"`: a signed-in user;
 * - `{ authenticated: check }`: a signed-in user the Check allows, typed as set;
 * - a Check alone, which also decides for nobody signed in (`user` is `undefined`), as a webhook's signature check does.
 *
 * Nobody signed in where a user is required is a 401, or a Page's redirect to
 * `/login`; a Check's `false` is a 403, and its `NotFound` a 404. Checks run on
 * the server only.
 *
 * On a Page or Endpoint, the sign-in is checked first, then the path's params
 * are loaded (one that names nothing is a 404), and then the Check runs with
 * them as `params`, beside the raw strings as `payload`:
 *
 * ```ts
 * access: { authenticated: ({ user, params }) => Shop.canEdit(user, params.shop) },
 * ```
 */
export type Access<Input, Params = unknown> =
	| "anyone"
	| "authenticated"
	| { readonly authenticated: Check<User, Input, Params> }
	| Check<User | undefined, Input, Params>;

/** The user a handler gets for its `access`: always set when one was required. */
export type UserFor<A> = A extends "authenticated" | { readonly authenticated: unknown }
	? User
	: User | undefined;
