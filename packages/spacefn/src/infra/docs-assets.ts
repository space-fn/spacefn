// The files of an App's Docs sites served as they are (the reader's styles and script, diagrams,
// the icons): `space gen` lists them in `.space/<app>/docs/assets.json` by URL path.
import { createReadStream, readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join } from "node:path";

const TYPES: Readonly<Record<string, string>> = {
	".css": "text/css; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".svg": "image/svg+xml",
};

/** Each file by its URL path, e.g. `/docs/_/reader.css`; none when the App has no Docs site. */
export const docsAssets = (root: string, out: string): Readonly<Record<string, string>> => {
	try {
		const file = join(root, ".space", out, "docs", "assets.json");
		return (JSON.parse(readFileSync(file, "utf8")) as { files: Record<string, string> }).files;
	} catch {
		return {};
	}
};

/** Answers a request for one of them in `space dev`, else passes it on. */
export const serveDocsAsset =
	(root: string, out: () => string) =>
	(req: IncomingMessage, res: ServerResponse, next: () => void): void => {
		const path = decodeURIComponent((req.url ?? "/").split("?")[0]!);
		const file = path.includes("/_/") ? docsAssets(root, out())[path] : undefined;
		if (!file) return next();
		res.setHeader("content-type", TYPES[extname(file)] ?? "application/octet-stream");
		createReadStream(file).pipe(res);
	};
