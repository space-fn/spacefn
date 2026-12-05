/**
 * The Kit's part of the Vite plugin: the icon sprite at `/__space/icons.svg`,
 * holding only the icons the App's source names, and the `/__space/ui`
 * showcase in dev (ADR 0014).
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";

import * as Kit from "spacefn/internal/kit";
import { isRunnableDevEnvironment, type Plugin, type ViteDevServer } from "vite";

import { iconNamesUsed, iconSprite } from "./icons/sprite.ts";
import { setTokens, themeTokens } from "./theme-tokens.ts";

/** Where `space dev` shows every Kit component: under `/__space`, clear of the App's routes. */
export const SHOWCASE_PATH = "/__space/ui";

/** The sprite for the icons named under `app/`, with the Kit's own. */
export const appSprite = async (root: string): Promise<string> =>
	iconSprite(await iconNamesUsed(join(root, "app")));

/** The App's `theme.css`: `app/<app>/theme.css` in a Stack, else `app/theme.css`. */
const themeOf = (root: string, out: string) =>
	[join(root, "app", out, "theme.css"), join(root, "app", "theme.css")].find(existsSync);

/** Where new tokens go when the App has no `theme.css` yet, as `make:theme` would put it. */
const newThemeOf = (root: string, out: string) =>
	existsSync(join(root, "app", "routes"))
		? join(root, "app", "theme.css")
		: join(root, "app", out, "theme.css");

const fsUrl = (path: string) =>
	`/@fs${path.startsWith("/") ? "" : "/"}${path.replaceAll("\\", "/")}`;

/** The icons `page` draws, so the dev sprite holds the showcase's too. */
const iconsDrawn = (page: string) =>
	Array.from(page.matchAll(/icons\.svg#([a-z0-9-]+)/g), (match) => match[1]!);

/**
 * The Kit as the dev server's ssr runner has it, so the showcase draws the Kit's
 * markup as it is now, in step with the CSS and client script Vite serves
 * fresh. Where that environment can't run modules here, the Kit loaded with
 * this plugin.
 */
const kitNow = async (dev: ViteDevServer, resolve: (id: string) => string): Promise<typeof Kit> => {
	const ssr = dev.environments.ssr;
	return ssr && isRunnableDevEnvironment(ssr)
		? ((await ssr.runner.import(resolve("spacefn/internal/kit"))) as typeof Kit)
		: Kit;
};

const showcasePage = async (dev: ViteDevServer, root: string, out: string) => {
	const resolve = createRequire(join(root, "package.json")).resolve;
	const theme = themeOf(root, out);
	return (await kitNow(dev, resolve))
		.showcase({
			css: [fsUrl(resolve("spacefn/ui/kit.css")), ...(theme ? [fsUrl(theme)] : [])],
			client: fsUrl(resolve("spacefn/ui/client")),
		})
		.toString();
};

const LIMIT = 64 * 1024;

const json = (res: ServerResponse, status: number, body: object) => {
	res.statusCode = status;
	res.setHeader("content-type", "application/json");
	res.end(JSON.stringify(body));
};

/**
 * Whether `req` came from a page of this dev server: a JSON POST whose Origin
 * names this host, so no other site can write the App's files through it.
 */
const fromShowcase = (req: IncomingMessage) => {
	const origin = req.headers.origin;
	const site = req.headers["sec-fetch-site"];
	if (req.method !== "POST" || !origin || (site !== undefined && site !== "same-origin"))
		return false;
	if (!(req.headers["content-type"] ?? "").startsWith("application/json")) return false;
	try {
		return new URL(origin).host === req.headers.host;
	} catch {
		return false;
	}
};

const bodyOf = (req: IncomingMessage) =>
	new Promise<string>((done, fail) => {
		let text = "";
		req.setEncoding("utf8");
		req.on("data", (chunk: string) => {
			text += chunk;
			if (text.length > LIMIT) {
				fail(new Error("too large"));
				req.destroy();
			}
		});
		req.on("end", () => done(text));
		req.on("error", fail);
	});

/** Writes the editor's tokens into the App's `theme.css`, making it if needed. */
const saveTheme = async (req: IncomingMessage, res: ServerResponse, root: string, out: string) => {
	if (!fromShowcase(req))
		return json(res, 403, { error: "Only the showcase page can save the theme." });
	let tokens: ReturnType<typeof themeTokens>;
	try {
		tokens = themeTokens(JSON.parse(await bodyOf(req)));
	} catch {
		tokens = undefined;
	}
	if (!tokens) return json(res, 400, { error: "Those aren't tokens the theme can take." });
	const existing = themeOf(root, out);
	const file = existing ?? newThemeOf(root, out);
	if (!existing) await mkdir(dirname(file), { recursive: true });
	const css = existing ? await readFile(file, "utf8") : "";
	await writeFile(file, setTokens(css, tokens));
	json(res, 200, { file: relative(root, file), created: !existing });
};

const serve = (dev: ViteDevServer, root: () => string, out: () => string) => {
	dev.middlewares.use((req, res, next) => {
		const path = (req.url ?? "").split("?")[0];
		if (path === Kit.ICON_SPRITE) {
			const sprite = async () =>
				iconSprite([
					...(await iconNamesUsed(join(root(), "app"))),
					...iconsDrawn(await showcasePage(dev, root(), out())),
				]);
			void sprite().then((svg) => {
				res.setHeader("content-type", "image/svg+xml");
				res.setHeader("cache-control", "no-cache");
				res.end(svg);
			}, next);
			return;
		}
		if (path === Kit.THEME_PATH) {
			void saveTheme(req, res, root(), out()).catch(next);
			return;
		}
		if (path !== SHOWCASE_PATH) return next();
		void showcasePage(dev, root(), out())
			.then((page) => dev.transformIndexHtml(SHOWCASE_PATH, page))
			.then((body) => {
				res.setHeader("content-type", "text/html; charset=utf-8");
				res.end(body);
			}, next);
	});
};

/** Serves the sprite and the showcase in dev, and writes the sprite into the client build. */
export const kit = (app: { readonly root: string; readonly out: string }): Plugin => ({
	name: "spacefn:kit",
	configureServer: (dev) => {
		if (dev.config.mode !== "test")
			serve(
				dev,
				() => app.root,
				() => app.out,
			);
	},
	generateBundle: async function () {
		if (this.environment.name !== "client") return;
		this.emitFile({
			type: "asset",
			fileName: Kit.ICON_SPRITE.slice(1),
			source: await appSprite(app.root),
		});
	},
});
