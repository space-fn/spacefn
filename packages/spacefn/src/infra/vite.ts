import { existsSync, readFileSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { Readable, type Duplex } from "node:stream";

import { Cause, Effect, Exit } from "effect";
import { assetEntryName, genPlan, uiClientEntry } from "spacefn/internal/codegen";
import { SPACE_PATH } from "spacefn/internal/kit";
import {
	formatSpaceError,
	SpaceError,
	CHANNELS_PATH,
	HSTS,
	SECURITY_HEADERS,
} from "spacefn/internal/runtime";
import type { PlatformName } from "spacefn/internal/runtime";
import {
	isRunnableDevEnvironment,
	loadEnv,
	type Manifest,
	type Plugin,
	type ResolvedConfig,
	type ViteDevServer,
} from "vite";

import { distDir } from "./build.ts";
import { docsAssets, serveDocsAsset } from "./docs-assets.ts";
import { DOCS_BASE, docsMismatch, loadDocs } from "./docs.ts";
import { loadInfra, pickApp } from "./load-infra.ts";
import { kit } from "./vite-kit.ts";
import { markdown } from "./vite-markdown.ts";

export interface SpaceViteOptions {
	/**
	 * The app root, where `package.json`, `app/`, `infra/` and `configs/` are. Default: the
	 * nearest folder with a `package.json`, from Vite's root (Alchemy roots Vite in `.space/`).
	 */
	readonly root?: string;
	/**
	 * Which App of the Stack in `infra/app.ts` to serve and build. Default: `SPACE_APP`,
	 * else the App whose `.space/<app>/` Vite is rooted in, else the only one.
	 */
	readonly app?: string;
}

/** What the plugins learn once Vite starts: the app root and, from codegen, the App's Platform and entries. */
interface App {
	root: string;
	platform: PlatformName;
	/** Its folder in `.space/`: `""` for a Stack of one App, else its name. */
	out: string;
	/** Its folder, e.g. `app` or `app/admin`. */
	dir: string;
	/** Its default Locale, whose Lang files give the keys. */
	defaultLocale: string;
	/** The browser's entries, e.g. `app/assets/main.ts`, relative to the root. */
	assets: readonly string[];
	/** Whether its routes have Effect UI pages, so `.space/[<app>/]ui/client.ts` is a browser entry too. */
	ui: boolean;
	/** Every App's `entry.ts` path, by App name. */
	entries: Readonly<Record<string, string>>;
	/** Its Docs sites' folders, absolute, so `space dev` renders a site again when a page changes. */
	docs: readonly string[];
}

const nearestPackage = (from: string) => {
	for (let dir = resolve(from); ; dir = dirname(dir)) {
		if (existsSync(join(dir, "package.json"))) return dir;
		if (dir === dirname(dir)) return resolve(from);
	}
};

/** The App Vite is rooted in, when its root is `.space/<app>/` (Alchemy roots each App's Vite there). */
const appOfRoot = (root: string, viteRoot: string | undefined) => {
	if (!viteRoot) return undefined;
	const path = relative(root, resolve(viteRoot)).replaceAll("\\", "/");
	return /^\.space\/([^/]+)\/?$/.exec(path)?.[1];
};

/**
 * The App name for `pickApp`: none when the Stack has one App of its own.
 * Under Vitest, with no name given, the first App does: `testApp(App)`
 * imports whichever App's entry a test asks for.
 */
export const appToPick = (
	apps: readonly { readonly name: string; readonly observe?: unknown }[],
	name: string | undefined,
	testing: boolean,
): string | undefined => {
	const own = apps.filter((app) => !app.observe);
	if (own.length === 1 && name !== "observe") return undefined;
	return name ?? (testing ? own[0]?.name : undefined);
};

/**
 * Reads the Stack and writes `.space/` before Vite resolves anything, so a
 * plain `vite build` or `vitest` is current too. Gives the App's plan, and
 * every App's `entry.ts` by name, for `testApp`.
 */
const generate = async (
	root: string,
	mode: "dev" | "prod",
	name: string | undefined,
	testing: boolean,
) => {
	const exit = await Effect.runPromiseExit(
		Effect.gen(function* () {
			const stack = yield* loadInfra(root);
			const app = yield* pickApp(stack, appToPick(stack.apps, name, testing));
			const { plans } = yield* genPlan(root, mode, stack);
			const entries = Object.fromEntries(plans.map((plan) => [plan.name, join(root, plan.entry)]));
			return { ...plans.find((plan) => plan.name === app.name)!, entries };
		}),
	);
	if (Exit.isSuccess(exit)) return exit.value;
	const error = Cause.squash(exit.cause);
	throw new Error(error instanceof SpaceError ? formatSpaceError(error) : String(error));
};

/** The Apps' entries, each imported when `testApp` asks for it. */
export const entriesModule = (entries: Readonly<Record<string, string>>): string =>
	[
		"export const entries = {",
		...Object.entries(entries).map(
			([name, file]) => `\t${JSON.stringify(name)}: () => import(${JSON.stringify(file)}),`,
		),
		"};",
		"",
	].join("\n");

/** What server code imports for the client's `<script>` and `<link>` tags. */
/**
 * What a Cloudflare client build carries beside its files. Workers Assets
 * answers a file before the Worker runs, so the app's own headers never reach
 * it: `_headers` gives every file the ones responses get, and the hashed
 * `/assets/*` the long-lived `Cache-Control` Bun sends them (Cloudflare adds
 * every matching rule's headers to a response). `.assetsignore`
 * keeps every dotfile but `.well-known/` out of the upload, as Bun
 * refuses them: a `.env` in `app/public/`, and Vite's manifest, which lists the
 * source files. Its patterns are gitignore's: `.*` at any depth, and nothing
 * below an ignored folder comes back, so `.well-known/.x` stays out too.
 * Neither file is itself served.
 */
export const cloudflareAssetFiles = (): Readonly<Record<string, string>> => ({
	".assetsignore": ".*\n!.well-known\n",
	_headers: `/*\n${Object.entries({ ...SECURITY_HEADERS, ...HSTS })
		.map(([name, value]) => `  ${name}: ${value}\n`)
		.join("")}\n/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n`,
});

export const ASSETS_ID = "spacefn/assets";
const RESOLVED_ASSETS_ID = "\0space:assets";

/** What `entry.ts` imports for its Platform's Capabilities. */
export const PLATFORM_ID = "spacefn/platform";
const RESOLVED_PLATFORM_ID = "\0space:platform";

/** What `testApp(App)` imports for the Apps' entries. */
export const ENTRIES_ID = "spacefn/internal/entries";

/**
 * What an import of `config/db.ts` (on Cloudflare, `infra/db.ts`) gets: the
 * file itself, then every `.space/db/<name>.ts`, whose `defineDatabase` fills
 * in its databases. So a database is whole wherever it's imported, not only
 * once the App has loaded. The folder follows the prefix, e.g. `\0spacefn:db:infra`.
 */
const DB_ID = "\0spacefn:db:";
const DB_FILE = /(^|[/#])(config|infra)\/db(\.[cm]?[jt]s)?$/;
const DB_FOLDERS = ["config", "infra"] as const;

/** The module a {@link DB_ID} stands for: the file's exports, its generated databases loaded. */
const dbModule = (file: string, generated: readonly string[]): string =>
	[file, ...generated]
		.map((path, i) =>
			i === 0 ? `export * from ${JSON.stringify(path)};` : `import ${JSON.stringify(path)};`,
		)
		.join("\n") + "\n";
const RESOLVED_ENTRIES_ID = "\0space:entries";

/** The client build's input when an App has none of its own but serves a Docs site, so its assets are emitted. */
const DOCS_CLIENT_ID = "spacefn/internal/docs-client";
const RESOLVED_DOCS_CLIENT_ID = "\0space:docs-client";

/** Packages with native code: left out of the Bun server bundle and installed beside it. */
const NATIVE = ["@libsql/client"];

/** Like {@link NATIVE}, when installed: PGlite reads its wasm and data files from beside its own module. */
const OPTIONAL_NATIVE = ["@effect/sql-pglite"];

/** Left out of the Bun server bundle and not installed: Bun's own module, and node's Redis client, which Bun never loads. */
const EXTERNAL = [...NATIVE, ...OPTIONAL_NATIVE, "bun", "redis"];

/**
 * `channelUpgrades` of `spacefn/internal/bun`, typed here: importing its types
 * would bring the node runtime's Bun types into every config that loads this file.
 */
interface ChannelUpgrades {
	readonly upgrade: (
		incoming: IncomingMessage,
		socket: Duplex,
		head: Buffer,
		request: Request | undefined,
		fetch: (request: Request) => Promise<Response>,
	) => Promise<void>;
	readonly terminate: () => void;
}

/** The installed version of `name`, found from its entry since not every package exports package.json. */
const installedVersion = async (resolve: (id: string) => string, name: string) => {
	for (let dir = dirname(resolve(name)); dir !== dirname(dir); dir = dirname(dir)) {
		const manifest = await readFile(join(dir, "package.json"), "utf8").then(
			(text) => JSON.parse(text) as { name?: string; version?: string },
			() => undefined,
		);
		if (manifest?.name === name && manifest.version) return manifest.version;
	}
	throw new Error(`spacefn: can't find the installed version of ${name}`);
};

/** Where the dev head's inline scripts are served, as one module the browser runs once. */
export const DEV_HEAD_URL = "@spacefn/dev-head.js";
const RESOLVED_DEV_HEAD_ID = "\0space:dev-head";

/**
 * The tags plugins put in a page's `<head>` in dev: Vite's client, and others
 * such as React's refresh preamble. Asked of Vite with a blank page, since
 * spacefn's pages aren't HTML files that Vite transforms. Inline module scripts
 * become one module at {@link DEV_HEAD_URL}, so a page that calls `assets(...)`
 * more than once still runs them once, before its entries.
 */
export const devHead = (page: string, base: string): { tags: string; code: string } => {
	const head = /<head>([\s\S]*)<\/head>/.exec(page)?.[1] ?? "";
	const inline: string[] = [];
	const tags = head
		.replace(/<script type="module">([\s\S]*?)<\/script>/g, (_, code: string) => {
			inline.push(code.trim());
			return inline.length === 1
				? `<script type="module" src="${base}${DEV_HEAD_URL}"></script>`
				: "";
		})
		.trim();
	return { tags, code: inline.join("\n") };
};

/**
 * One asset entry's tags, in load order: in dev, the plugins' {@link devHead}
 * and then the source; in a build, its CSS, the chunks it imports and the
 * script, from the manifest.
 */
export const entryTags = (
	entry: string,
	base: string,
	manifest: Manifest | undefined,
	head = `<script type="module" src="${base}@vite/client"></script>`,
): string[] => {
	if (!manifest)
		return [
			head,
			entry.endsWith(".css")
				? `<link rel="stylesheet" href="${base}${entry}">`
				: `<script type="module" src="${base}${entry}"></script>`,
		];
	const styles = new Set<string>();
	const preloads = new Set<string>();
	let script: string | undefined;
	const visit = (key: string, top: boolean) => {
		const chunk = manifest[key];
		if (!chunk) return;
		if (chunk.file.endsWith(".css")) styles.add(chunk.file);
		else if (top) script = chunk.file;
		else preloads.add(chunk.file);
		for (const css of chunk.css ?? []) styles.add(css);
		for (const imported of chunk.imports ?? []) visit(imported, false);
	};
	visit(entry, true);
	return [
		...[...styles].map((file) => `<link rel="stylesheet" href="${base}${file}">`),
		...[...preloads].map((file) => `<link rel="modulepreload" href="${base}${file}">`),
		...(script ? [`<script type="module" src="${base}${script}"></script>`] : []),
	];
};

/** The site's stylesheet and scripts, `app/assets/site.*`: on every Effect UI page. */
export const SITE_ENTRY = "site";

/**
 * An Effect UI page's tags: the `site` entry's, if `app/assets/` has one, then
 * the UI app's browser entry, each tag once.
 */
export const uiEntryTags = (
	client: string,
	assets: readonly string[],
	base: string,
	manifest: Manifest | undefined,
	head?: string,
): string[] => {
	const site = assets.find((file) => assetEntryName(file) === SITE_ENTRY);
	return [
		...new Set([
			...(site ? entryTags(site, base, manifest, head) : []),
			...entryTags(client, base, manifest, head),
		]),
	];
};

/**
 * `spacefn/assets` for the app: `assets(...names)` joins those entries' tags,
 * each tag once; `uiTags()` gives the Effect UI app's browser entry.
 */
export const assetsModule = (
	tags: Readonly<Record<string, readonly string[]>>,
	ui: readonly string[] = [],
): string =>
	`import { html, once, raw } from "spacefn/html";
const tags = ${JSON.stringify(tags)};
export const assets = (...names) => {
	const last = names.at(-1);
	const nonce = typeof last === "object" && last !== null ? names.pop().nonce : undefined;
	if (nonce !== undefined && !/^[A-Za-z0-9+/_=-]+$/.test(nonce)) throw new Error("spacefn/assets: a nonce is base64 text");
	const seen = new Set();
	for (const name of names) {
		const entry = Object.hasOwn(tags, name) ? tags[name] : undefined;
		if (!entry) throw new Error(\`spacefn/assets: there's no entry "\${name}"; the entries are app/assets/'s files: \${Object.keys(tags).join(", ") || "none"}\`);
		for (const tag of entry) seen.add(nonce === undefined ? tag : tag.replace(/^<(script|link)\\b/, \`<$1 nonce="\${nonce}"\`));
	}
	// Each through once, so other assets(...) calls don't repeat them.
	return html\`\${[...seen].map((tag) => once(raw(tag)))}\`;
};
export const uiTags = () => ${JSON.stringify(ui.join("\n"))};
`;

/** Prints where `path` is, under the dev server's own URLs. */
const announce = (dev: ViteDevServer, label: string, path: string, after?: () => void) => {
	let printed = false;
	const print = (where: string) => {
		printed = true;
		dev.config.logger.info(`  ➜  ${`${label}:`.padEnd(8)} ${where}`);
		after?.();
	};
	// Next to Vite's URLs when something prints them (Bun's dev server does)...
	const printUrls = dev.printUrls.bind(dev);
	dev.printUrls = () => {
		printUrls();
		const local = dev.resolvedUrls?.local[0];
		if (local) print(new URL(path, local).href);
	};
	// ...else once the server listens. Alchemy serves it behind its own URL, so only the path is known.
	dev.httpServer?.once("listening", () => {
		setTimeout(() => printed || print(`${path} on the app's URL`), 1_000).unref();
	});
};

/**
 * A warning when `APP_URL`, where links in mail point, isn't on the dev server:
 * `http://localhost:3000` when it serves `http://localhost:5173/`, say.
 */
export const appUrlMismatch = (
	appUrl: string | undefined,
	served: readonly string[],
): string | undefined => {
	if (!appUrl || served.length === 0) return undefined;
	const origin = URL.parse(appUrl)?.origin;
	if (origin === undefined || served.some((url) => URL.parse(url)?.origin === origin))
		return undefined;
	return `APP_URL is ${appUrl}, but the dev server is at ${served[0]}: links in mail won't reach it. Set APP_URL=${URL.parse(served[0]!)!.origin} in .env.`;
};

/** Warns, under Vite's URLs, when the App's `APP_URL` points elsewhere. */
const checkAppUrl = (dev: ViteDevServer, root: string) => {
	const { APP_URL } = loadEnv(dev.config.mode, root, "APP_URL");
	const printUrls = dev.printUrls.bind(dev);
	dev.printUrls = () => {
		printUrls();
		const urls = dev.resolvedUrls;
		const mismatch = appUrlMismatch(APP_URL, urls ? [...urls.local, ...urls.network] : []);
		if (mismatch) dev.config.logger.warn(`  ${mismatch}`);
	};
};

/** The docs reader at /__space/docs/, when the app has spacefn-docs. */
const serveDocs = async (dev: ViteDevServer, root: string) => {
	const docs = await loadDocs(root);
	if (!docs) return;
	const reader = docs.appDocs({ root, base: DOCS_BASE });
	// Before Vite's own middleware, so its fallbacks don't answer first.
	dev.middlewares.use((req, res, next) => void reader.handle(req, res, next));
	dev.httpServer?.once("close", reader.close);
	announce(dev, "Docs", DOCS_BASE, () => {
		const mismatch = docsMismatch(docs);
		if (mismatch) dev.config.logger.warn(`  ${mismatch}`);
	});
};

/**
 * Renders the Docs sites again when a file in their folders changes. The new
 * `.space/docs/` module then reloads the page, as any server change does.
 */
const watchDocs = (dev: ViteDevServer, app: App, render: () => Promise<unknown>) => {
	if (app.docs.length === 0) return;
	dev.watcher.add(app.docs);
	let timer: ReturnType<typeof setTimeout> | undefined;
	const changed = (file: string) => {
		if (!app.docs.some((dir) => file.startsWith(dir + sep))) return;
		clearTimeout(timer);
		timer = setTimeout(
			() => void render().catch((error) => dev.config.logger.error(String(error))),
			100,
		);
	};
	for (const event of ["add", "change", "unlink"] as const) dev.watcher.on(event, changed);
};

/** The App's build folder: its own on Bun, so a Stack's Apps don't overwrite each other; `dist/` on Cloudflare, where Alchemy deploys from. */
const dist = (app: App) => join(app.root, distDir(app.platform === "bun" ? app.out : ""));

/** The parts every Platform shares: root, output folders, assets, client-first build, reloads. */
const core = (options: SpaceViteOptions, app: App): Plugin => {
	const hasClient = () => app.assets.length > 0 || app.ui;
	const clientOut = () => join(dist(app), "client");
	let config: ResolvedConfig;
	let server: ViteDevServer | undefined;
	/** The App the config picked, to render its Docs sites again with. */
	let pick: string | undefined;
	let head: Promise<{ tags: string; code: string }> | undefined;
	const headOf = (dev: ViteDevServer) =>
		(head ??= dev
			.transformIndexHtml("/", "<html><head></head><body></body></html>")
			.then((page) => devHead(page, config.base)));
	/** The client build's manifest after a build; in dev, the plugins' head tags instead. */
	const built = async () => {
		const manifest =
			config.command === "build" && hasClient()
				? (JSON.parse(
						await readFile(join(clientOut(), ".vite", "manifest.json"), "utf8"),
					) as Manifest)
				: undefined;
		const tags = !manifest && server ? (await headOf(server)).tags : undefined;
		return { manifest, tags };
	};
	return {
		name: "spacefn",
		// Before Vite's resolver, which would find the real spacefn/assets (a stub) in node_modules.
		enforce: "pre",
		config: async (user, env) => {
			app.root = options.root ?? nearestPackage(user.root ?? process.cwd());
			const { root } = app;
			const name = options.app ?? process.env.SPACE_APP ?? appOfRoot(root, user.root);
			const plan = await generate(
				root,
				env.command === "build" ? "prod" : "dev",
				name,
				env.mode === "test",
			);
			app.platform = plan.platform;
			app.out = plan.out;
			app.dir = plan.dir;
			app.defaultLocale = plan.lang?.default ?? "en";
			app.assets = plan.assets;
			app.ui = plan.ui.length > 0;
			app.entries = plan.entries;
			app.docs = (plan.docs ?? []).map((site) => resolve(root, site.info.dir));
			pick = name;
			const own = app.ui ? [...app.assets, uiClientEntry(app.out)] : app.assets;
			const docs = Object.keys(docsAssets(root, app.out)).length > 0;
			const inputs =
				own.length > 0 ? own.map((file) => join(root, file)) : docs ? [DOCS_CLIENT_ID] : [];
			return {
				root,
				// The App's <dir>/public/: served as they are at /, before the app, and copied into the client build.
				publicDir: join(root, plan.dir, "public"),
				build: { outDir: dist(app) },
				environments: {
					client: {
						build: {
							outDir: clientOut(),
							emptyOutDir: true,
							manifest: true,
							...(inputs.length > 0 ? { rolldownOptions: { input: inputs } } : {}),
						},
					},
				},
				// Vitest runs an installed spacefn outside Vite, where spacefn/internal/entries is the stub, not this plugin's module.
				test: { server: { deps: { inline: ["spacefn"] } } },
				server: {
					watch: {
						// Vite's watcher doesn't read .gitignore; Alchemy's log would reload pages in a loop.
						ignored: [
							`${join(root, ".alchemy")}/**`,
							"**/.space/data/**",
							`${join(root, "dist")}/**`,
						],
					},
				},
			};
		},
		// public/ belongs with the client build only, not in the server bundles.
		configEnvironment: (name) =>
			name === "client" ? undefined : { build: { copyPublicDir: false } },
		configResolved: (resolved) => {
			config = resolved;
			// Test mode swaps in the memory Platform: a build of it would keep its data in memory.
			if (resolved.command === "build" && resolved.mode === "test")
				throw new Error(
					formatSpaceError(
						new SpaceError({
							code: "BUILD_TEST_MODE",
							message: "An App can't be built in test mode: it would run on the memory Platform",
							hint: "Build without --mode test. Test mode is for Vitest.",
						}),
					),
				);
		},
		generateBundle(_, bundle) {
			if (this.environment.name !== "client") return;
			for (const [fileName, file] of Object.entries(bundle))
				if (file.type === "chunk" && file.facadeModuleId === RESOLVED_DOCS_CLIENT_ID)
					delete bundle[fileName];
			// The Docs sites' assets, served as files beside the client's.
			for (const [path, file] of Object.entries(docsAssets(app.root, app.out)))
				this.emitFile({ type: "asset", fileName: path.slice(1), source: readFileSync(file) });
			if (app.platform !== "cloudflare") return;
			// The App's own, in <dir>/public/, is copied over these.
			for (const [fileName, source] of Object.entries(cloudflareAssetFiles()))
				if (!existsSync(join(app.root, app.dir, "public", fileName)))
					this.emitFile({ type: "asset", fileName, source });
		},
		configureServer: async (dev) => {
			server = dev;
			if (dev.config.mode === "test") return;
			announce(dev, "Space", `${SPACE_PATH}/`);
			checkAppUrl(dev, app.root);
			await serveDocs(dev, app.root);
			dev.middlewares.use(serveDocsAsset(app.root, () => app.out));
			watchDocs(dev, app, () => generate(app.root, "dev", pick, false));
		},
		async resolveId(id, importer) {
			if (DB_FILE.test(id) && importer && !importer.startsWith(DB_ID)) {
				const generated = join(app.root, ".space", "db") + sep;
				const resolved = await this.resolve(id, importer, { skipSelf: true });
				const file = resolved?.id.split("?")[0];
				const folder = DB_FOLDERS.find((dir) => file === join(app.root, dir, "db.ts"));
				if (folder && !importer.startsWith(generated)) return DB_ID + folder;
				return resolved;
			}
			if (id === ASSETS_ID) return RESOLVED_ASSETS_ID;
			if (id === PLATFORM_ID) return RESOLVED_PLATFORM_ID;
			if (id === ENTRIES_ID) return RESOLVED_ENTRIES_ID;
			if (id === DOCS_CLIENT_ID) return RESOLVED_DOCS_CLIENT_ID;
			if (id === `/${DEV_HEAD_URL}`) return RESOLVED_DEV_HEAD_ID;
			return undefined;
		},
		load: async (id) => {
			const folder = DB_FOLDERS.find((dir) => id === DB_ID + dir);
			if (folder) {
				const dir = join(app.root, ".space", "db");
				const generated = existsSync(dir)
					? (await readdir(dir))
							.filter((f) => f.endsWith(".ts"))
							.sort()
							.map((f) => join(dir, f))
					: [];
				return dbModule(join(app.root, folder, "db.ts"), generated);
			}
			// The App's Platform, so entry.ts is the same file on every Platform; in Vitest, the memory Platform.
			if (id === RESOLVED_PLATFORM_ID && config.mode === "test")
				return 'export { memoryPlatform as platform } from "spacefn/testing";\n';
			if (id === RESOLVED_PLATFORM_ID)
				return `export { platform } from ${JSON.stringify(`spacefn/internal/${app.platform}`)};\n`;
			if (id === RESOLVED_ENTRIES_ID) return entriesModule(app.entries);
			if (id === RESOLVED_DOCS_CLIENT_ID) return "";
			if (id === RESOLVED_DEV_HEAD_ID) return server ? (await headOf(server)).code : "";
			if (id !== RESOLVED_ASSETS_ID) return undefined;
			const { manifest, tags } = await built();
			// Vite's dev server reaches a file outside its root, as Observe's own are, at /@fs/.
			const assets = manifest
				? app.assets
				: app.assets.map((file) =>
						file.startsWith("../") ? `@fs${resolve(config.root, file)}` : file,
					);
			return assetsModule(
				Object.fromEntries(
					assets.map((file) => [
						assetEntryName(file),
						entryTags(file, config.base, manifest, tags),
					]),
				),
				app.ui ? uiEntryTags(uiClientEntry(app.out), assets, config.base, manifest, tags) : [],
			);
		},
		buildApp: {
			// The server bundles embed the client manifest, so the client goes first.
			order: "pre",
			handler: async (builder) => {
				const client = builder.environments.client;
				if (client && hasClient() && !client.isBuilt) await builder.build(client);
			},
		},
		hotUpdate(update) {
			// The new server code runs on the next request; reload the page to make one.
			if (this.environment.config.consumer === "server" && update.modules.length > 0)
				server?.environments.client.hot.send({ type: "full-reload" });
		},
	};
};

// ---------------------------------------------------------------------------
// Bun

interface DevApp {
	readonly fetch: (request: Request, clientIp?: string) => Promise<Response>;
	readonly startJobs: () => () => Promise<void>;
	readonly dispose: () => Promise<void>;
}

const toRequest = (req: IncomingMessage, origin: string): Request => {
	const headers = new Headers();
	for (const [name, value] of Object.entries(req.headers))
		if (value !== undefined && !name.startsWith(":"))
			for (const item of Array.isArray(value) ? value : [value]) headers.append(name, item);
	const method = req.method ?? "GET";
	const controller = new AbortController();
	req.once("close", () => req.complete || controller.abort());
	return new Request(new URL(req.originalUrl ?? req.url ?? "/", origin), {
		method,
		headers,
		signal: controller.signal,
		...(method === "GET" || method === "HEAD"
			? {}
			: { body: Readable.toWeb(req) as unknown as ReadableStream, duplex: "half" }),
	} as RequestInit);
};

const send = async (res: ServerResponse, response: Response) => {
	res.statusCode = response.status;
	for (const [name, value] of response.headers)
		if (name !== "set-cookie") res.setHeader(name, value);
	const cookies = response.headers.getSetCookie();
	if (cookies.length > 0) res.setHeader("set-cookie", cookies);
	if (!response.body) return void res.end();
	res.flushHeaders();
	const reader = response.body.getReader();
	res.once("close", () => void reader.cancel().catch(() => {}));
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		res.write(value);
	}
	res.end();
};

declare module "node:http" {
	interface IncomingMessage {
		originalUrl?: string | undefined;
	}
}

/**
 * Bun: the dev server answers with `.space/[<app>/]app.ts`, loaded through
 * the `ssr` environment so server edits apply on the next request, and runs its
 * Jobs and schedule in-process (production gives them their own processes). A
 * build bundles `.space/[<app>/]server.ts` into `dist/[<app>/]server/index.js`.
 */
const bun = (app: App): Plugin => {
	const isBun = () => app.platform === "bun";
	const serverOut = () => join(dist(app), "server");
	const require = createRequire(import.meta.url);
	return {
		name: "spacefn:bun",
		// After core's config hook, which finds the root and the App's Platform.
		config: () =>
			isBun()
				? {
						// Otherwise Vite's SPA fallback rewrites / to /index.html before the app sees it.
						appType: "custom",
						environments: {
							ssr: {
								resolve: { noExternal: true, external: EXTERNAL },
								build: {
									outDir: serverOut(),
									emptyOutDir: true,
									minify: true,
									target: "esnext",
									rolldownOptions: {
										input: {
											index: join(app.root, ".space", app.out, "server.ts"),
										},
										external: EXTERNAL,
									},
								},
							},
						},
						builder: {},
					}
				: undefined,
		buildApp: {
			// A `pre` buildApp hook makes Vite skip the rest; build whatever is left.
			order: "post",
			handler: async (builder) => {
				if (!isBun()) return;
				// The client went first, in core's hook, if the App has one.
				for (const [name, environment] of Object.entries(builder.environments))
					if (name !== "client" && !environment.isBuilt) await builder.build(environment);
			},
		},
		async writeBundle() {
			if (!isBun() || this.environment.name !== "ssr") return;
			// The native packages the bundle leaves out, for `bun install` in the image.
			const dependencies: Record<string, string> = {};
			for (const name of NATIVE) dependencies[name] = await installedVersion(require.resolve, name);
			for (const name of OPTIONAL_NATIVE) {
				const version = await installedVersion(require.resolve, name).catch(() => undefined);
				if (version) dependencies[name] = version;
			}
			await writeFile(
				join(serverOut(), "package.json"),
				`${JSON.stringify({ private: true, type: "module", dependencies }, null, "\t")}\n`,
			);
		},
		configureServer(server) {
			// Vitest runs Vite in test mode; the app's tests serve it themselves.
			if (!isBun() || server.config.mode === "test") return;
			const environment = server.environments.ssr;
			if (!environment || !isRunnableDevEnvironment(environment))
				throw new Error("spacefn: the ssr environment can't run modules in this process");
			const entry = join(app.root, ".space", app.out, "app.ts");
			let current: { module: unknown; app: DevApp; stopJobs: () => Promise<void> } | undefined;
			let loading: Promise<DevApp> | undefined;
			const load = (): Promise<DevApp> =>
				(loading ??= (async () => {
					try {
						const module = (await environment.runner.import(entry)) as { default: DevApp };
						if (current?.module === module) return current.app;
						const previous = current;
						current = { module, app: module.default, stopJobs: module.default.startJobs() };
						if (previous) {
							await previous.stopJobs();
							await previous.app.dispose();
						}
						return current.app;
					} finally {
						loading = undefined;
					}
				})());
			server.watcher.on("change", () => {
				// Pick the edit up in the jobs too, not only on the next request.
				setTimeout(() => void load().catch(() => {}), 100);
			});
			server.httpServer?.once(
				"listening",
				() => void load().catch((error) => console.error(error)),
			);
			// WebSocket Channels; Vite's own HMR socket answers only its own upgrades.
			// Loaded on the first one, so a dev server without Channels never loads the node runtime.
			let sockets: Promise<ChannelUpgrades> | undefined;
			server.httpServer?.on("upgrade", async (req: IncomingMessage, socket, head: Buffer) => {
				if (!(req.url ?? "").startsWith(`${CHANNELS_PATH}/`)) return;
				const request = toRequest(req, `http://${req.headers.host ?? "localhost"}`);
				sockets ??= import("spacefn/internal/bun" as string).then(
					(node: { channelUpgrades: () => ChannelUpgrades }) => node.channelUpgrades(),
				);
				void (await sockets).upgrade(req, socket, head, request, (request) =>
					load().then((app) => app.fetch(request, req.socket.remoteAddress)),
				);
			});
			server.httpServer?.once("close", () => {
				void sockets?.then((open) => open.terminate());
				void current?.stopJobs().then(() => current?.app.dispose());
			});
			// After Vite's own middleware, so /@vite/client and source files are served first.
			return () => {
				server.middlewares.use((req, res, next) => {
					const origin = `http://${req.headers.host ?? "localhost"}`;
					load()
						.then((app) => app.fetch(toRequest(req, origin), req.socket.remoteAddress))
						.then((response) => send(res, response))
						.catch((error) => {
							server.ssrFixStacktrace(error as Error);
							next(error);
						});
				});
			};
		},
	};
};

/**
 * The spacefn Vite plugin, for the app's `configs/vite.ts`. When Vite starts
 * it reads the Stack in `infra/app.ts`, writes `.space/` from `app/`, then
 * serves and builds one App for its Platform.
 *
 * ```ts
 * export default defineConfig({ plugins: [space()] });
 * ```
 */
export const space = (options: SpaceViteOptions = {}): Plugin[] => {
	const app: App = {
		root: options.root ?? process.cwd(),
		platform: "cloudflare",
		out: "",
		dir: "app",
		defaultLocale: "en",
		assets: [],
		ui: false,
		entries: {},
		docs: [],
	};
	return [core(options, app), kit(app), markdown(app), bun(app)];
};
