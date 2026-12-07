import { openAsBlob } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";

import { clientPath, fileResponse, type RequestHeaders } from "spacefn/internal/runtime";

/** What Vite's client build holds; anything else goes as bytes. */
const TYPES: Record<string, string> = {
	".avif": "image/avif",
	".css": "text/css",
	".gif": "image/gif",
	".html": "text/html; charset=utf-8",
	".ico": "image/x-icon",
	".jpeg": "image/jpeg",
	".jpg": "image/jpeg",
	".js": "text/javascript",
	".json": "application/json",
	".map": "application/json",
	".mjs": "text/javascript",
	".mp3": "audio/mpeg",
	".mp4": "video/mp4",
	".otf": "font/otf",
	".pdf": "application/pdf",
	".png": "image/png",
	".svg": "image/svg+xml",
	".ttf": "font/ttf",
	".txt": "text/plain; charset=utf-8",
	".wasm": "application/wasm",
	".webm": "video/webm",
	".webmanifest": "application/manifest+json",
	".webp": "image/webp",
	".woff": "font/woff",
	".woff2": "font/woff2",
};

/**
 * A file of the client build, or undefined to let the app answer, under Node
 * or Bun. Hashed `/assets/` are cached for good. The bytes are read from disk
 * as they are sent.
 */
export const staticFile = async (
	root: string,
	method: string,
	url: string,
	headers: RequestHeaders = {},
): Promise<Response | undefined> => {
	const allowed = clientPath(method, url);
	if (!allowed) return undefined;
	const path = resolve(root, `.${allowed.pathname}`);
	if (!path.startsWith(root + sep)) return undefined;
	// A symlink in the build must not lead out of it.
	const [real, realRoot] = await Promise.all([realpath(path), realpath(root)]).catch(() => []);
	if (!real || !realRoot || !real.startsWith(realRoot + sep)) return undefined;
	const info = await stat(real).catch(() => undefined);
	if (!info?.isFile()) return undefined;
	return fileResponse(method, headers, {
		size: info.size,
		modified: info.mtimeMs,
		type: TYPES[extname(path)] ?? "application/octet-stream",
		cacheControl: allowed.cacheControl,
		read: async (start, end) => (await openAsBlob(real)).slice(start, end),
	});
};
