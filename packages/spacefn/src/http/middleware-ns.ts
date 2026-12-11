/**
 * Middleware: what runs around a request. The entry lists them in `before`,
 * `app/routes/_middleware.ts` in its default export.
 *
 * ```ts
 * export default App.entry(manifest, {
 *   before: [Middleware.staticFiles(), Middleware.cors({ origins: ["https://shop.example"] })],
 *   onError: Middleware.errorPage,
 * });
 * ```
 */
import { authenticated } from "./access.ts";
import { cors } from "./cors.ts";
import { csrf } from "./csrf.ts";
import { middleware, type Middleware as MiddlewareShape } from "./middleware.ts";
import { errorPage } from "./respond.ts";
import { staticFiles } from "./static.ts";

/** One middleware, made with `Middleware.make`. */
export type Middleware = MiddlewareShape;

export const Middleware = {
	/** A middleware from `apply`, which wraps the rest of the request: `(next) => ...`. */
	make: middleware,
	cors,
	csrf,
	staticFiles,
	/** What a failed request answers: an HTML page for browsers, JSON for the rest. The entry's `onError`. */
	errorPage,
	/** Lets only a signed-in user through: a 401, or a redirect to `/login` for a browser. */
	authenticated,
} as const;
