import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServer } from "effect/http";

import { DbConnector, resources } from "../src/app-layer.ts";
import { bundleOf, planDocs, seoHead } from "../src/codegen/docs.ts";
import type { AppPlan } from "../src/codegen/plan.ts";
import { Docs, DOCS_ORIGIN, type DocsBundle, docsFile, sitemapXml } from "../src/docs.ts";
import { httpLayer } from "../src/http/app.ts";
import type { ManifestRoute } from "../src/manifest.ts";
import { used } from "./codegen-fixtures.ts";

const html = (body: string) => ({ type: "text/html; charset=utf-8", body });

const bundle: DocsBundle = {
	base: "/docs/",
	files: {
		"/docs/": html("home"),
		"/docs/guide/start": html("start"),
		"/docs/guide/": html("guide"),
	},
	sitemap: ["/docs/", "/docs/guide/start"],
};

describe("docsFile", () => {
	it("finds a page with or without its trailing slash", () => {
		expect(docsFile(bundle, "/docs/", "https://a.test")?.body).toBe("home");
		expect(docsFile(bundle, "/docs", "https://a.test")?.body).toBe("home");
		expect(docsFile(bundle, "/docs/guide/start/", "https://a.test")?.body).toBe("start");
		expect(docsFile(bundle, "/docs/guide", "https://a.test")?.body).toBe("guide");
		expect(docsFile(bundle, "/docs/nope", "https://a.test")).toBeUndefined();
	});

	it("serves the sitemap with the request's origin, only when asked for", () => {
		const xml = docsFile(bundle, "/docs/sitemap.xml", "https://a.test");
		expect(xml?.type).toContain("xml");
		expect(xml?.body).toBe(sitemapXml("https://a.test", bundle.sitemap!));
		expect(xml?.body).toContain("<loc>https://a.test/docs/guide/start</loc>");
		const { sitemap: _, ...plain } = bundle;
		expect(docsFile(plain, "/docs/sitemap.xml", "https://a.test")).toBeUndefined();
	});
});

describe("seoHead", () => {
	it("links each page at the origin it is served from, filled in by docsFile", () => {
		const head = seoHead({ title: "Hand & book", image: "/og.png" })({
			path: "/docs/start",
			description: 'Say "hi"',
		});
		const page = { base: "/docs/", files: { "/docs/start": html(head) } };
		const served = docsFile(page, "/docs/start", "https://a.test")!.body;
		expect(served).not.toContain(DOCS_ORIGIN);
		expect(served).toContain('<link rel="canonical" href="https://a.test/docs/start">');
		expect(served).toContain('<meta name="description" content="Say &quot;hi&quot;">');
		expect(served).toContain('<meta property="og:site_name" content="Hand &amp; book">');
		expect(served).toContain('<meta property="og:image" content="https://a.test/og.png">');
		expect(seoHead({ title: "h" })({ path: "/", description: "" })).not.toContain("og:image");
	});
});

describe("bundleOf", () => {
	it("keeps pages, their Markdown and text assets, and lists file assets apart", () => {
		const { bundle, assets } = bundleOf(
			{
				pages: [
					{ path: "/docs", html: "<p>home</p>", markdown: "# home" },
					{ path: "/docs/start", html: "<p>start</p>", markdown: "# start" },
				],
				assets: [
					{ name: "reader.css", file: "/pkg/reader.css" },
					{ name: "search.json", text: "[]" },
				],
				llms: "# Handbook",
			},
			"/docs/",
		);
		expect(Object.keys(bundle.files).sort()).toEqual([
			"/docs",
			"/docs/_/search.json",
			"/docs/index.md",
			"/docs/llms.txt",
			"/docs/start",
			"/docs/start.md",
		]);
		expect(bundle.files["/docs/start.md"]!.type).toContain("text/markdown");
		expect(assets).toEqual({ "/docs/_/reader.css": "/pkg/reader.css" });
	});
});

describe("Docs.make", () => {
	it("refuses a name that isn't a slug", () => {
		expect(() => Docs.make("Hand Book", { dir: "docs" })).toThrow(/valid name/);
	});

	it("serves the rendered files from its route", async () => {
		const Handbook = Docs.make("handbook", { dir: "docs" });
		const route = {
			path: "/docs/*",
			params: ["path"],
			catchAll: "path",
			file: "app/routes/docs/[[...path]].ts",
			module: { default: Handbook.route },
		} as ManifestRoute;
		const services = resources({
			resources: [Handbook],
			db: [],
			docs: [{ name: "handbook", module: { default: bundle } }],
		}).pipe(Layer.provide(Layer.succeed(DbConnector, () => undefined))) as Layer.Layer<any>;
		const layer = httpLayer({ routes: [route], middleware: [], resources: [] }, services).pipe(
			Layer.provide(HttpServer.layerServices),
		) as Layer.Layer<HttpRouter.HttpRouter>;
		const app = HttpRouter.toWebHandler(layer, { disableLogger: true });
		try {
			const get = (path: string) => app.handler(new Request(`http://app.test${path}`));
			const page = await get("/docs/guide/start");
			expect(page.status).toBe(200);
			expect(page.headers.get("content-type")).toContain("text/html");
			expect(await page.text()).toBe("start");
			expect(await (await get("/docs")).text()).toBe("home");
			expect((await get("/docs/missing")).status).toBe(404);
		} finally {
			await app.dispose();
		}
	});
});

describe("planDocs", () => {
	let root: string;
	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "spacefn-docs-"));
	});
	afterEach(() => rm(root, { recursive: true, force: true }));

	const write = (files: Record<string, string>) =>
		Effect.promise(async () => {
			for (const [file, body] of Object.entries(files)) {
				await mkdir(dirname(join(root, file)), { recursive: true });
				await writeFile(join(root, file), body);
			}
		});

	const Handbook = Docs.make("handbook", { dir: "handbook", title: "Handbook" });
	const plan = (routes: { file: string; path: string }[]) =>
		({
			name: "web",
			dir: "app",
			routes,
			resources: [used(Handbook, "Handbook", "infra/docs.ts")],
		}) as unknown as AppPlan;

	it.effect("takes the base from the route file that mounts the site", () =>
		Effect.gen(function* () {
			const file = "app/routes/guide/[[...path]].ts";
			yield* write({
				[file]:
					'import { Handbook } from "../../../infra/docs.ts";\nexport default Handbook.route;\n',
			});
			const [docs] = yield* planDocs(root, plan([{ file, path: "/guide/*" }]));
			expect(docs?.base).toBe("/guide/");
			expect(docs?.info.title).toBe("Handbook");
		}),
	);

	it.effect("serves from the root for app/routes/[[...path]].ts", () =>
		Effect.gen(function* () {
			const file = "app/routes/[[...path]].ts";
			yield* write({ [file]: "export default Handbook.route;" });
			const [docs] = yield* planDocs(root, plan([{ file, path: "/*" }]));
			expect(docs?.base).toBe("/");
		}),
	);

	it.effect("fails when no route mounts it, or the route isn't a catch-all", () =>
		Effect.gen(function* () {
			const unmounted = yield* Effect.flip(planDocs(root, plan([])));
			expect(unmounted.code).toBe("DOCS_UNMOUNTED");
			const file = "app/routes/guide.ts";
			yield* write({ [file]: "export default Handbook.route;" });
			const narrow = yield* Effect.flip(planDocs(root, plan([{ file, path: "/guide" }])));
			expect(narrow.code).toBe("DOCS_ROUTE");
		}),
	);
});
