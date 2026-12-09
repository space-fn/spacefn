import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { testApp } from "spacefn/testing";

import { Web } from "#infra/app.ts";

const get = (path: string) =>
	Effect.gen(function* () {
		const app = yield* testApp(Web);
		const response = yield* app.fetch(path, { redirect: "manual" });
		return { response, body: yield* Effect.promise(() => response.text()) };
	});

// Canonical links, the sitemap and robots.txt use the origin the site is served at: here, the test's.
describe("the docs site", () => {
	it.effect("serves each page with its canonical URL and description", () =>
		Effect.gen(function* () {
			const { response, body } = yield* get("/folders/app/routes");
			expect(response.status).toBe(200);
			expect(body).toContain('<link rel="canonical" href="http://localhost/folders/app/routes">');
			expect(body).toMatch(/<meta name="description" content="[^"]+">/);
			expect(body).not.toContain("%DOCS_ORIGIN%");
			expect(body).toContain('<meta property="og:image" content="http://localhost/og.png">');
			expect((yield* get("/")).body).toContain('href="http://localhost"');
		}),
	);

	it.effect("redirects a trailing slash to the page's one URL, and answers 404 for no page", () =>
		Effect.gen(function* () {
			const slash = (yield* get("/guides/")).response;
			expect([slash.status, slash.headers.get("location")]).toEqual([308, "/guides"]);
			expect((yield* get("/guides")).body).toContain(
				'<link rel="canonical" href="http://localhost/guides">',
			);
			expect((yield* get("/nope")).response.status).toBe(404);
		}),
	);

	it.effect("serves each page as Markdown at its path with .md", () =>
		Effect.gen(function* () {
			const { response, body } = yield* get("/folders/app/routes.md");
			expect(response.status).toBe(200);
			expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
			expect(body).toMatch(/^# /);
			expect((yield* get("/index.md")).body).toMatch(/^# /);
			expect((yield* get("/nope.md")).response.status).toBe(404);
		}),
	);

	it.effect("serves llms.txt and the reader's search index", () =>
		Effect.gen(function* () {
			expect((yield* get("/llms.txt")).body).toMatch(/^# spacefn/);
			expect((yield* get("/_/search.json")).response.headers.get("content-type")).toBe(
				"application/json",
			);
		}),
	);

	it.effect("lists every page in the sitemap, which robots.txt names", () =>
		Effect.gen(function* () {
			const sitemap = (yield* get("/sitemap.xml")).body;
			expect(sitemap).toContain("<loc>http://localhost/folders/app/routes</loc>");
			expect((yield* get("/robots.txt")).body).toContain("Sitemap: http://localhost/sitemap.xml");
		}),
	);
});
