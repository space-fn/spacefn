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
 * `"anyone"`, `"authenticated"` (a signed-in user), or a policy that decides
 * from the user and the input. The policy runs on the server only.
 */
export type Access<Input> =
	| "anyone"
	| "authenticated"
	| ((input: {
			readonly user: User | undefined;
			readonly payload: Input;
	  }) => Effect.Effect<boolean, unknown, any>);
