import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, realpath, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { createBuilder, createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
	appToPick,
	appUrlMismatch,
	assetsModule,
	cloudflareAssetFiles,
	DEV_HEAD_URL,
	devHead,
	entryTags,
	uiEntryTags,
} from "../../src/infra/vite.ts";
import { captureLogs, REQUEST_LOG } from "../logs.ts";
import { fixtureApp } from "./fixture.ts";

captureLogs(REQUEST_LOG);

const until = async (check: () => Promise<boolean>, ms = 10_000) => {
	for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100)))
		if (await check().catch(() => false)) return;
	throw new Error("timed out");
};

/** The `assets` that `assetsModule` exports, with `raw` as plain text. */
const assetsOf = (tags: Record<string, string[]>) =>
	// oxlint-disable-next-line typescript/no-implied-eval -- runs the generated module's own code
	new Function(
		assetsModule(tags)
			.replace(
				'import { html, once, raw } from "spacefn/html";',
				"const raw = (text) => text, once = raw, html = (_, list) => list.join('');",
			)
			.replace(/^export const uiTags = .*$/m, "")
			.replace("export const assets =", "return"),
	)() as (...names: string[]) => string;

/** The `uiTags` that `assetsModule` exports. */
const uiTagsOf = (ui: string[]) =>
	// oxlint-disable-next-line typescript/no-implied-eval -- runs the generated module's own code
	new Function(
		/^export const uiTags = (.*);$/m
			.exec(assetsModule({}, ui))![0]
			.replace("export const uiTags =", "return"),
	)() as () => string;

/** The headers a `_headers` file gives a path: every matching rule's, in file order, as Cloudflare applies them. */
const cloudflareHeaders = (file: string, path: string) => {
	const headers: Record<string, string> = {};
	for (const [pattern, ...lines] of file.split("\n\n").map((rule) => rule.trim().split("\n"))) {
		if (!new RegExp(`^${pattern!.replaceAll("*", ".*")}$`).test(path)) continue;
		for (const line of lines) {
			const [name, value] = line.trim().split(/:\s*(.*)/, 2) as [string, string];
			const key = name.toLowerCase();
			headers[key] = headers[key] ? `${headers[key]}, ${value}` : value;
		}
	}
	return headers;
};

describe("cloudflareAssetFiles", () => {
	it("gives hashed assets Bun's immutable Cache-Control on top of the security headers", () => {
		const file = cloudflareAssetFiles()._headers!;
		const asset = cloudflareHeaders(file, "/assets/app-1a2b.js");
		expect(asset["cache-control"]).toBe("public, max-age=31536000, immutable");
		expect(asset["x-content-type-options"]).toBe("nosniff");
		expect(asset["strict-transport-security"]).toBeDefined();
		const page = cloudflareHeaders(file, "/index.html");
		expect(page["cache-control"]).toBeUndefined();
		expect(page["x-content-type-options"]).toBe("nosniff");
	});

	it("keeps every dotfile but .well-known/ out of the upload, read as Alchemy reads it", async () => {
		// Alchemy's own parser of `.assetsignore`, which uploads the files.
		const cloudflare = createRequire(import.meta.url).resolve("@alchemy.run/cloudflare");
		const { parseIgnoreRules } = (await import(
			createRequire(cloudflare).resolve("@alchemy.run/node-utils/ignore-rules")
		)) as {
			parseIgnoreRules: (
				lines: string[],
				dialect: "gitignore",
			) => { ignores: (path: string) => boolean };
		};
		const rules = parseIgnoreRules(
			cloudflareAssetFiles()[".assetsignore"]!.split("\n").filter(Boolean),
			"gitignore",
		);
		const uploaded = (path: string) => !rules.ignores(path);
		for (const path of [
			".env",
			".htaccess",
			".git/config",
			".vite/manifest.json",
			"docs/.env",
			".well-known/.secret",
		])
			expect(uploaded(path), path).toBe(false);
		for (const path of [
			"index.html",
			"assets/app-1a2b.js",
			".well-known/security.txt",
			"docs/.well-known/x",
		])
			expect(uploaded(path), path).toBe(true);
	});
});

describe("appToPick", () => {
	const apps = [{ name: "web" }, { name: "admin" }, { name: "observe", observe: true }];

	it("needs no name for a Stack of one App, and takes a name given", () => {
		expect(appToPick([apps[0]!, apps[2]!], undefined, false)).toBeUndefined();
		expect(appToPick([apps[0]!, apps[2]!], "observe", false)).toBe("observe");
		expect(appToPick(apps, "admin", true)).toBe("admin");
	});

	it("takes the first App under Vitest when there are several, and none otherwise", () => {
		expect(appToPick(apps, undefined, true)).toBe("web");
		expect(appToPick(apps, undefined, false)).toBeUndefined();
	});
});

describe("uiTags", () => {
	it("joins the Effect UI entry's tags, empty without one", () => {
		expect(
			uiTagsOf([
				'<script type="module" src="/a.js"></script>',
				'<link rel="stylesheet" href="/a.css">',
			])(),
		).toBe('<script type="module" src="/a.js"></script>\n<link rel="stylesheet" href="/a.css">');
		expect(uiTagsOf([])()).toBe("");
	});
});

describe("uiEntryTags", () => {
	it("puts the site entry before the UI app's, each tag once", () => {
		expect(
			uiEntryTags(
				".space/ui/client.ts",
				["app/assets/admin.css", "app/assets/site.css"],
				"/",
				undefined,
			),
		).toEqual([
			'<script type="module" src="/@vite/client"></script>',
			'<link rel="stylesheet" href="/app/assets/site.css">',
			'<script type="module" src="/.space/ui/client.ts"></script>',
		]);
	});

	it("has only the UI app's entry without a site entry", () => {
		expect(uiEntryTags(".space/ui/client.ts", ["app/assets/admin.css"], "/", undefined)).toEqual([
			'<script type="module" src="/@vite/client"></script>',
			'<script type="module" src="/.space/ui/client.ts"></script>',
		]);
	});
});

describe("assets", () => {
	it("writes the response's nonce on each tag, and refuses one that isn't base64", () => {
		const assets = assetsOf({
			site: [
				'<script type="module" src="/a.js"></script>',
				'<link rel="stylesheet" href="/a.css">',
			],
		}) as (...names: (string | { nonce?: string })[]) => string;
		expect(assets("site", { nonce: "r4nd0m+/=" })).toBe(
			'<script nonce="r4nd0m+/=" type="module" src="/a.js"></script><link nonce="r4nd0m+/=" rel="stylesheet" href="/a.css">',
		);
		expect(assets("site", {})).toBe(
			'<script type="module" src="/a.js"></script><link rel="stylesheet" href="/a.css">',
		);
		expect(() => assets("site", { nonce: '"><script>' })).toThrow(/nonce is base64/);
	});
});

describe("entryTags", () => {
	it("points at the source in dev, behind the Vite client", () => {
		expect(entryTags("app/assets/style.css", "/", undefined)).toEqual([
			'<script type="module" src="/@vite/client"></script>',
			'<link rel="stylesheet" href="/app/assets/style.css">',
		]);
	});

	it("points at the hashed files of a build, with their CSS and preloads", () => {
		const manifest = {
			"app/assets/main.ts": {
				file: "assets/main-1.js",
				css: ["assets/main-2.css"],
				imports: ["_shared.js"],
				isEntry: true,
			},
			"_shared.js": { file: "assets/shared-3.js" },
		};
		expect(entryTags("app/assets/main.ts", "/", manifest)).toEqual([
			'<link rel="stylesheet" href="/assets/main-2.css">',
			'<link rel="modulepreload" href="/assets/shared-3.js">',
			'<script type="module" src="/assets/main-1.js"></script>',
		]);
	});
});

describe("devHead", () => {
	it("keeps the plugins' tags and serves their inline scripts as one module", () => {
		const page =
			'<html><head><script type="module">import a from "/@react-refresh";\na(window);</script>' +
			'<script type="module" src="/@vite/client"></script>' +
			'<script type="module">window.b = 1;</script></head><body></body></html>';
		expect(devHead(page, "/")).toEqual({
			tags:
				`<script type="module" src="/${DEV_HEAD_URL}"></script>` +
				'<script type="module" src="/@vite/client"></script>',
			code: 'import a from "/@react-refresh";\na(window);\nwindow.b = 1;',
		});
	});
});

describe("assets", () => {
	const assets = assetsOf({
		site: ["<vite>", "<site.css>"],
		main: ["<vite>", "<shared.css>", "<main.js>"],
		admin: ["<vite>", "<shared.css>", "<admin.js>"],
	});

	it("joins the entries' tags in the order asked, each tag once", () => {
		expect(assets("site", "main", "admin")).toBe("<vite><site.css><shared.css><main.js><admin.js>");
		expect(assets("admin")).toBe("<vite><shared.css><admin.js>");
	});

	it("names the entries when asked for one that isn't", () => {
		expect(() => assets("mian")).toThrow(
			"there's no entry \"mian\"; the entries are app/assets/'s files: site, main, admin",
		);
		expect(() => assets("toString")).toThrow("no entry");
	});
});

describe("the Bun app", () => {
	let app: Awaited<ReturnType<typeof fixtureApp>>;
	beforeAll(async () => {
		app = await fixtureApp("services-bun");
		process.env.SPACE_DATA_DIR = join(app.data, "dev");
	});
	afterAll(() => app.cleanup());

	describe("in dev", () => {
		let server: ViteDevServer;
		let base: string;
		beforeAll(async () => {
			// As Alchemy runs it: rooted in .space/, whose vite.config.ts re-exports configs/vite.ts.
			server = await createServer({
				configFile: join(app.root, ".space", "vite.config.ts"),
				root: join(app.root, ".space"),
				server: { port: 0 },
				logLevel: "silent",
			});
			await server.listen();
			base = server.resolvedUrls!.local[0]!.replace(/\/$/, "");
		});
		afterAll(() => server.close());

		it("serves the docs reader at /__space/docs/, with the app around it", async () => {
			const docs = await fetch(`${base}/__space/docs/`);
			expect(docs.status).toBe(200);
			expect(await docs.text()).toContain("<title>Introduction · spacefn docs</title>");
			expect((await fetch(`${base}/__space/docs/_/reader.css`)).status).toBe(200);
			expect((await fetch(`${base}/__space/docsx`)).status).not.toBe(302);
		});

		it("answers with the app and the source tags", async () => {
			const page = await (await fetch(`${base}/`)).text();
			expect(page).toContain('<script type="module" src="/@vite/client"></script>');
			expect(page).toContain('<link rel="stylesheet" href="/app/assets/style.css">');
			expect((await fetch(`${base}/app/assets/main.ts`)).status).toBe(200);
		});

		it("serves public/ at /", async () => {
			expect(await (await fetch(`${base}/robots.txt`)).text()).toBe("User-agent: *\n");
		});

		it("runs queue consumers in-process", async () => {
			await fetch(`${base}/send`, { method: "POST" });
			await until(async () => (await (await fetch(`${base}/`)).text()).includes("done in dev"));
		});

		it("renders an imported .md file to data, and again when it changes", async () => {
			const file = join(app.root, "app", "about.md");
			await writeFile(file, "---\ntitle: About\n---\n## Hi\n\n```ts\nconst a = 1;\n```\n");
			const page = async () =>
				((await server.ssrLoadModule(file)) as { default: Record<string, unknown> }).default;
			expect(await page()).toEqual({
				html: expect.stringContaining('<h2 id="hi">'),
				toc: [{ depth: 2, text: "Hi", id: "hi" }],
				frontmatter: { title: "About" },
				title: "About",
			});
			// Highlighted when building: the module is data, with nothing to import.
			const { code } = (await server.environments.ssr.transformRequest(file))!;
			expect(code).toContain("shiki");
			expect(code).not.toMatch(/\bimport\b/);
			await writeFile(file, "# Changed\n");
			await until(async () => (await page()).title === "Changed");
		});

		it("serves an edited server file on the next request", async () => {
			const file = join(app.root, "app", "routes", "version.ts");
			const source = await readFile(file, "utf8");
			try {
				expect(await (await fetch(`${base}/version`)).text()).toBe("v1");
				await writeFile(file, source.replace('"v1"', '"v2"'));
				await until(async () => (await (await fetch(`${base}/version`)).text()) === "v2");
			} finally {
				await writeFile(file, source);
			}
		});
	});

	it("refuses a build in test mode, which would ship the memory Platform", async () => {
		await expect(
			createBuilder({
				configFile: join(app.root, "configs", "vite.ts"),
				root: app.root,
				mode: "test",
				logLevel: "silent",
			}),
		).rejects.toThrow(/BUILD_TEST_MODE/);
	});

	describe("built", () => {
		beforeAll(async () => {
			// As space build runs it: the app's own config, rooted at the app.
			const builder = await createBuilder({
				configFile: join(app.root, "configs", "vite.ts"),
				root: app.root,
				logLevel: "silent",
			});
			await builder.buildApp();
			// What installing dist/server does (S22): its one dependency, beside the bundle.
			const libsql = await realpath(
				fileURLToPath(new URL("../../node_modules/@libsql/client", import.meta.url)),
			);
			await mkdir(join(app.root, "dist/server/node_modules/@libsql"), { recursive: true });
			await symlink(libsql, join(app.root, "dist/server/node_modules/@libsql/client"));
		});

		const runtimes = spawnSync("bun", ["--version"]).status === 0 ? ["node", "bun"] : ["node"];

		it.each(runtimes)(
			"is one server bundle that serves the hashed client under %s",
			async (runtime) => {
				const manifest = JSON.parse(
					await readFile(join(app.root, "dist/server/package.json"), "utf8"),
				);
				// The native packages, and PGlite, which reads its wasm beside its own module.
				expect(Object.keys(manifest.dependencies)).toEqual([
					"@libsql/client",
					"@effect/sql-pglite",
				]);
				expect(existsSync(join(app.root, "dist/server/robots.txt"))).toBe(false);
				const port = 4800 + Math.floor(Math.random() * 100);
				const server = spawn(runtime, [join(app.root, "dist/server/index.js")], {
					env: {
						...process.env,
						PORT: String(port),
						SPACE_DATA_DIR: join(app.data, `built-${runtime}`),
					},
					stdio: "ignore",
				});
				try {
					const base = `http://127.0.0.1:${port}`;
					await until(async () => (await fetch(`${base}/version`)).ok);
					const page = await (await fetch(`${base}/`)).text();
					const script = /src="(\/assets\/main-[\w-]+\.js)"/.exec(page)?.[1];
					expect(script).toBeDefined();
					expect(page).not.toContain("@vite/client");
					const asset = await fetch(base + script);
					expect(asset.headers.get("cache-control")).toContain("immutable");
					expect(await (await fetch(`${base}/robots.txt`)).text()).toBe("User-agent: *\n");
					expect((await fetch(`${base}/.vite/manifest.json`)).status).toBe(404);
					expect((await fetch(`${base}/up`)).status).toBe(200);
				} finally {
					server.kill("SIGTERM");
				}
			},
		);
	});
});

describe("appUrlMismatch", () => {
	const served = ["http://localhost:5173/", "http://192.168.1.2:5173/"];

	it("says nothing when APP_URL is the dev server, or isn't set", () => {
		expect(appUrlMismatch("http://localhost:5173", served)).toBeUndefined();
		expect(appUrlMismatch("http://192.168.1.2:5173/app", served)).toBeUndefined();
		expect(appUrlMismatch(undefined, served)).toBeUndefined();
	});

	it("names the dev server's origin when APP_URL points elsewhere", () => {
		expect(appUrlMismatch("http://localhost:3000", served)).toContain(
			"Set APP_URL=http://localhost:5173 in .env",
		);
	});
});

describe.each([
	{ example: "mini-shopify", file: "#config/db.ts", db: "ShopDb" },
	{ example: "services-cloudflare", file: "#infra/db.ts", db: "Main" },
] as const)("a module that imports $file", ({ example, file, db }) => {
	let app: Awaited<ReturnType<typeof fixtureApp>>;
	let server: ViteDevServer;
	beforeAll(async () => {
		app = await fixtureApp(example);
		server = await createServer({
			configFile: join(app.root, "configs", "vite.ts"),
			root: app.root,
			mode: "test",
			server: { middlewareMode: true },
			logLevel: "silent",
		});
	});
	afterAll(async () => {
		await server.close();
		await app.cleanup();
	});

	it("gets its databases whole, without the App loading them", async () => {
		const probe = join(app.root, "lib", "probe.ts");
		await mkdir(join(app.root, "lib"), { recursive: true });
		await writeFile(probe, `export { ${db} } from "${file}";\n`);
		const module = (await server.ssrLoadModule(probe)) as Record<string, { layer: unknown }>;
		expect(module[db]!.layer).toBeTypeOf("function");
	});
});
