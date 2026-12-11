import { Effect } from "effect";
import { HttpServerRequest } from "effect/http";

import { Forbidden } from "./errors.ts";
import { middleware, type Middleware } from "./middleware.ts";

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

export interface CsrfOptions {
	/** Other origins allowed to make changes, e.g. `https://admin.example.com`. The app's own origin always is. */
	readonly origins?: readonly string[];
	/**
	 * The session cookie, `session` (Auth's own) unless set. A request carrying
	 * it but no browser signals is refused.
	 */
	readonly cookie?: string;
}

const parse = (origin: string) => {
	try {
		return new URL(origin);
	} catch {
		return undefined;
	}
};

/**
 * Whether a state-changing request's browser signals show it came from an allowed origin.
 * The app's own origin matches by host, so a proxy that ends TLS (the app sees `http:`) still matches;
 * an `http:` Origin never matches an app served over `https:`, where a network attacker could have forged the page.
 */
export const isSameSite = (
	headers: { readonly origin?: string | undefined; readonly secFetchSite?: string | undefined },
	ownOrigin: string,
	allowed: readonly string[],
): boolean => {
	if (headers.origin) {
		if (allowed.includes(headers.origin)) return true;
		const from = parse(headers.origin);
		const own = parse(ownOrigin);
		if (!from || !own || from.host !== own.host) return false;
		return !(own.protocol === "https:" && from.protocol === "http:");
	}
	return headers.secFetchSite === "same-origin" || headers.secFetchSite === "none";
};

/**
 * Refuses cross-site state changes with a 403. Browsers always send `Origin`
 * or `Sec-Fetch-Site`, and those must look same-site, session or not (which
 * also stops login CSRF). A request with neither header is refused only when
 * it carries the session cookie (`session`, Auth's default), so non-browser API
 * clients keep working.
 *
 * A request with `Authorization: Bearer` and no cookie passes from any origin:
 * the caller's own code put the token there, so there is nothing a page could
 * have forged. With a cookie beside it the check stands.
 *
 * Every App runs it around all its requests; the entry's `csrf` gives it options or turns
 * it off. It is also a middleware, for a folder that needs its own:
 *
 * ```ts
 * // app/entry.ts
 * export default App.entry(manifest, { csrf: { cookie: "__Host-session" } });
 * ```
 */
export const csrf = (options: CsrfOptions = {}): Middleware =>
	middleware((next) =>
		Effect.gen(function* () {
			const request = yield* HttpServerRequest.HttpServerRequest;
			if (SAFE.has(request.method)) return yield* next;
			const bearer = /^Bearer\s/i.test(request.headers["authorization"] ?? "");
			if (bearer && request.headers["cookie"] === undefined) return yield* next;
			const signals = {
				origin: request.headers["origin"],
				secFetchSite: request.headers["sec-fetch-site"],
			};
			const hasSignals = signals.origin !== undefined || signals.secFetchSite !== undefined;
			const hasSession = request.cookies[options.cookie ?? "session"] !== undefined;
			if (!hasSignals && !hasSession) return yield* next;
			// `originalUrl` is absolute for web requests; the host header covers the rest.
			const own = new URL(request.originalUrl, `http://${request.headers["host"] ?? "localhost"}`)
				.origin;
			if (!isSameSite(signals, own, options.origins ?? []))
				return yield* new Forbidden({ message: "Cross-site request refused" });
			return yield* next;
		}),
	);
