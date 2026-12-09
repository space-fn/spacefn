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

describe("the docs site", () => {
	it.effect("serves each page with its canonical URL and description", () =>
		Effect.gen(function* () {
			const { response, body } = yield* get("/folders/app/routes");
			expect(response.status).toBe(200);
			expect(body).toContain(
				'<link rel="canonical" href="https://spacefn.dev/folders/app/routes">',
			);
			expect(body).toMatch(/<meta name="description" content="[^"]+">/);
			expect(body).not.toContain("%SITE_URL%");
			expect((yield* get("/")).body).toContain('href="https://spacefn.dev"');
		}),
	);

	it.effect("redirects a trailing slash to the page's one URL, and answers 404 for no page", () =>
		Effect.gen(function* () {
			const slash = (yield* get("/guides/")).response;
			expect([slash.status, slash.headers.get("location")]).toEqual([308, "/guides"]);
			expect((yield* get("/guides")).body).toContain(
				'<link rel="canonical" href="https://spacefn.dev/guides">',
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

	it.effect("lists every page in the sitemap, which robots.txt names", () =>
		Effect.gen(function* () {
			const sitemap = (yield* get("/sitemap.xml")).body;
			expect(sitemap).toContain("<loc>https://spacefn.dev/folders/app/routes</loc>");
			expect((yield* get("/robots.txt")).body).toContain(
				"Sitemap: https://spacefn.dev/sitemap.xml",
			);
		}),
	);
});
