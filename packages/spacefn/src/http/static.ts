import { Context, Effect } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

import { middleware, type Middleware } from "./middleware.ts";

/**
 * Where a target finds the files of the client build. Bun's production server
 * provides it (`dist/client`); Cloudflare serves them as assets before the
 * Worker runs, and Vite serves the sources in dev, so neither provides it.
 */
export class StaticFiles extends Context.Service<
	StaticFiles,
	{
		/** The file for a `GET` or `HEAD` of `path`, or `undefined` to let the app answer. */
		readonly lookup: (method: string, path: string) => Promise<Response | undefined>;
	}
>()("spacefn/StaticFiles") {}

/** A request the client build may answer: its decoded path and how long the file may be cached. */
export interface ClientPath {
	readonly pathname: string;
	readonly cacheControl: string;
}

/**
 * Whether a request may be answered from the client build at all, for every
 * target's {@link StaticFiles}: so one can't serve what another refuses. Only
 * `GET` and `HEAD`, and never a dotfile (.env, .git, .vite/manifest.json,
 * `..`); /.well-known/ is public. Hashed `/assets/` are cached for good.
 */
export const clientPath = (method: string, url: string): ClientPath | undefined => {
	if (method !== "GET" && method !== "HEAD") return undefined;
	let pathname: string;
	try {
		pathname = decodeURIComponent(url);
	} catch {
		return undefined;
	}
	if (/\/\.(?!well-known\/)/.test(pathname)) return undefined;
	return {
		pathname,
		cacheControl: pathname.startsWith("/assets/")
			? "public, max-age=31536000, immutable"
			: "no-cache",
	};
};

/**
 * Serves the client build before anything else runs, for the entry's
 * `before`: where the target has {@link StaticFiles}, a request for one of
 * its files gets the file; every other request goes on to the app.
 */
export const staticFiles = (): Middleware =>
	middleware((next) =>
		Effect.gen(function* () {
			const files = yield* Effect.serviceOption(StaticFiles);
			if (files._tag === "None") return yield* next;
			const request = yield* HttpServerRequest.HttpServerRequest;
			const path = request.url.split("?")[0]!;
			const file = yield* Effect.promise(() => files.value.lookup(request.method, path));
			return file ? HttpServerResponse.fromWeb(file) : yield* next;
		}),
	);
