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
 * What an API token may do, from {@link Register}'s `abilities`; any string
 * until they are registered:
 *
 * ```ts
 * declare module "spacefn/ui" {
 *   interface Register { abilities: "orders:read" | "orders:write" }
 * }
 * ```
 */
export type Ability = Register extends { readonly abilities: infer A extends string } ? A : string;

/** A policy: decides from the user and the input. Policies are plain functions beside the Model. */
export type Policy<U, Input> = (input: {
	readonly user: U;
	readonly payload: Input;
}) => Effect.Effect<boolean, unknown, any>;

/**
 * Who may call a Query, Command, Page or Endpoint:
 *
 * - `"anyone"`;
 * - `"authenticated"`: a signed-in user;
 * - `{ authenticated: policy }`: a signed-in user the policy allows, typed as set;
 * - a policy alone, which also decides for nobody signed in (`user` is `undefined`), as a webhook's signature check does.
 *
 * Nobody signed in where a user is required is a 401, or a Page's redirect to
 * `/login`; a policy's `false` is a 403. Policies run on the server only.
 *
 * ```ts
 * access: { authenticated: ({ user, payload }) => Shop.canEdit(user, payload.shop) },
 * ```
 */
export type Access<Input> =
	| "anyone"
	| "authenticated"
	| { readonly authenticated: Policy<User, Input> }
	| Policy<User | undefined, Input>;

/** The user a handler gets for its `access`: always set when one was required. */
export type UserFor<A> = A extends "authenticated" | { readonly authenticated: unknown }
	? User
	: User | undefined;
