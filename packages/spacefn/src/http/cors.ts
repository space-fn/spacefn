import { HttpMiddleware } from "effect/http";

import { toSeconds, type DurationInput } from "../duration.ts";
import { middleware, type Middleware } from "./middleware.ts";

export interface CorsOptions {
	/** The origins whose pages may read the responses, e.g. `https://admin.example.com`; `"*"` for any. */
	readonly origins: readonly string[] | "*";
	/** The methods a preflight allows. All of them by default. */
	readonly methods?: readonly string[];
	/** The request headers a preflight allows. By default, the ones it asks for. */
	readonly headers?: readonly string[];
	/** The response headers a page may read, besides the few a browser always shows. */
	readonly exposedHeaders?: readonly string[];
	/** How long a browser may keep a preflight's answer, such as `"10 minutes"`. */
	readonly maxAge?: DurationInput;
	/** Lets a page send and receive cookies. Browsers refuse it with `origins: "*"`. */
	readonly credentials?: boolean;
}

/**
 * Lets pages on other origins call a folder's routes: it answers the
 * browser's preflight (`OPTIONS`) and adds the `access-control-*` headers to
 * the responses. Without it a browser refuses to show another site a response.
 *
 * ```ts
 * // app/routes/api/_middleware.ts
 * export default cors({ origins: ["https://admin.example.com"] });
 * ```
 *
 * The cross-site check still refuses a change from another origin: name the
 * same origins in the entry's `csrf.origins`, or turn it off there.
 */
export const cors = (options: CorsOptions): Middleware =>
	middleware(
		HttpMiddleware.cors({
			allowedOrigins: options.origins === "*" ? [] : options.origins,
			allowedMethods: options.methods,
			allowedHeaders: options.headers,
			exposedHeaders: options.exposedHeaders,
			maxAge: options.maxAge === undefined ? undefined : toSeconds(options.maxAge),
			credentials: options.credentials,
		}),
	);
