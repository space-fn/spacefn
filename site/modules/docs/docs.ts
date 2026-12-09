// The docs pages as the site serves them, with its sitemap and robots.txt.
import { Effect } from "effect";
import { HttpServerResponse } from "effect/http";
import { NotFound } from "spacefn";

import { SiteUrl } from "#infra/env.ts";

import { ORIGIN } from "./head.ts";
import { pages } from "./pages.gen.js";

// Pages change only with a deploy; caches may keep them a few minutes.
const CACHE = { "cache-control": "public, max-age=300" };

/**
 * The page at `path`, with the site's URL filled in. With `.md` (`/guides/routes.md`, or
 * `/index.md` for `/`), its Markdown instead, for agents.
 */
export const page = Effect.fn("Docs.page")(function* (path: string) {
	const markdown = path.endsWith(".md");
	const at = markdown ? path.slice(0, -".md".length).replace(/^\/index$/, "/") : path;
	const found = Object.hasOwn(pages, at) ? pages[at] : undefined;
	if (!found) return yield* new NotFound({ message: `No page at ${path}` });
	if (markdown)
		return HttpServerResponse.text(found.markdown, {
			contentType: "text/markdown; charset=utf-8",
			headers: CACHE,
		});
	const origin = yield* SiteUrl;
	return HttpServerResponse.text(found.html.replaceAll(ORIGIN, origin), {
		contentType: "text/html; charset=utf-8",
		headers: CACHE,
	});
});

export const sitemap = Effect.fn("Docs.sitemap")(function* () {
	const origin = yield* SiteUrl;
	const urls = Object.keys(pages)
		.map((path) => `<url><loc>${origin}${path === "/" ? "" : path}</loc></url>`)
		.join("");
	return HttpServerResponse.text(
		`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`,
		{ contentType: "application/xml; charset=utf-8", headers: CACHE },
	);
});

export const robots = Effect.fn("Docs.robots")(function* () {
	const origin = yield* SiteUrl;
	return HttpServerResponse.text(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`, {
		headers: CACHE,
	});
});
