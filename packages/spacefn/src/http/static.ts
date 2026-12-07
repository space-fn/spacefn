import { Context, Effect } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

import { middleware, type Middleware } from "./middleware.ts";

/**
 * Where a target finds the files of the client build. The Node Platform's server
 * provides it (`dist/client`); Cloudflare serves them as assets before the
 * Worker runs, and Vite serves the sources in dev, so neither provides it.
 */
export class StaticFiles extends Context.Service<
	StaticFiles,
	{
		/**
		 * The file for a `GET` or `HEAD` of `path`, or `undefined` to let the app
		 * answer. `headers` are the request's, lowercase, for `If-None-Match` and `Range`.
		 */
		readonly lookup: (
			method: string,
			path: string,
			headers?: RequestHeaders,
		) => Promise<Response | undefined>;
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

/** A request's headers by lowercase name. */
export type RequestHeaders = Readonly<Record<string, string | undefined>>;

/** A file of the client build, as a Platform found it. */
export interface StaticFile {
	readonly size: number;
	/** When it last changed, in epoch milliseconds. */
	readonly modified: number;
	readonly type: string;
	readonly cacheControl: string;
	/** Its bytes from `start` up to `end` (not included). */
	readonly read: (start: number, end: number) => BodyInit | Promise<BodyInit>;
}

/** The one range of `bytes=…` within `size`; "none" when it lies outside, undefined when it isn't one range. */
const rangeOf = (
	header: string,
	size: number,
): { start: number; end: number } | "none" | undefined => {
	const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
	if (!match || (match[1] === "" && match[2] === "")) return undefined;
	if (match[1] === "") {
		// The last n bytes.
		const last = Number(match[2]);
		return last === 0 || size === 0 ? "none" : { start: Math.max(0, size - last), end: size };
	}
	const start = Number(match[1]);
	const end = match[2] === "" ? size : Math.min(Number(match[2]) + 1, size);
	return start >= size || start >= end ? "none" : { start, end };
};

/**
 * The response for a file of the client build, the same on every Platform
 * that serves them itself: an `ETag` and `Last-Modified`, so a file that
 * didn't change answers 304 without its bytes, and one `Range` of it (a video
 * seeking, a download resuming) answers 206.
 */
export const fileResponse = async (
	method: string,
	headers: RequestHeaders,
	file: StaticFile,
): Promise<Response> => {
	const seconds = Math.floor(file.modified / 1000);
	const etag = `"${seconds.toString(16)}-${file.size.toString(16)}"`;
	const common = {
		"content-type": file.type,
		"cache-control": file.cacheControl,
		etag,
		"last-modified": new Date(seconds * 1000).toUTCString(),
		"accept-ranges": "bytes",
	};
	const since = Date.parse(headers["if-modified-since"] ?? "");
	const known = headers["if-none-match"];
	const unchanged =
		known === undefined
			? seconds * 1000 <= since
			: known
					.split(",")
					.some((tag) => tag.trim() === "*" || tag.trim().replace(/^W\//, "") === etag);
	if (unchanged) return new Response(null, { status: 304, headers: common });
	// A range of another version of the file would be garbage: then all of it is sent.
	const ifRange = headers["if-range"];
	const sameFile =
		ifRange === undefined || ifRange.trim() === etag || Date.parse(ifRange) === seconds * 1000;
	const range =
		headers.range === undefined || !sameFile ? undefined : rangeOf(headers.range, file.size);
	if (range === "none")
		return new Response(null, {
			status: 416,
			headers: { ...common, "content-range": `bytes */${file.size}` },
		});
	const { start, end } = range ?? { start: 0, end: file.size };
	return new Response(method === "HEAD" ? null : await file.read(start, end), {
		status: range ? 206 : 200,
		headers: {
			...common,
			"content-length": String(end - start),
			...(range ? { "content-range": `bytes ${start}-${end - 1}/${file.size}` } : {}),
		},
	});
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
			const file = yield* Effect.promise(() =>
				files.value.lookup(request.method, path, request.headers),
			);
			return file ? HttpServerResponse.fromWeb(file) : yield* next;
		}),
	);
