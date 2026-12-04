/**
 * The Kit's part of the Vite plugin: the icon sprite at `/__space/icons.svg`,
 * holding only the icons the App's source names, and the `/ui` showcase in
 * dev (ADR 0014).
 */
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import type { Plugin, ViteDevServer } from "vite";

import { ICON_SPRITE } from "../kit/core/node.ts";
import { iconNamesUsed, iconSprite } from "../kit/icons/sprite.ts";
import { showcase } from "../kit/showcase.ts";

/** Where `space dev` shows every Kit component. */
export const SHOWCASE_PATH = "/ui";

/** The sprite for the icons named under `app/`, with the Kit's own. */
export const appSprite = async (root: string): Promise<string> =>
	iconSprite(await iconNamesUsed(join(root, "app")));

/** The App's `theme.css`: `app/<app>/theme.css` in a Stack, else `app/theme.css`. */
const themeOf = (root: string, out: string) =>
	[join(root, "app", out, "theme.css"), join(root, "app", "theme.css")].find(existsSync);

const fsUrl = (path: string) =>
	`/@fs${path.startsWith("/") ? "" : "/"}${path.replaceAll("\\", "/")}`;

/** The icons `page` draws, so the dev sprite holds the showcase's too. */
const iconsDrawn = (page: string) =>
	Array.from(page.matchAll(/icons\.svg#([a-z0-9-]+)/g), (match) => match[1]!);

const showcasePage = (root: string, out: string) => {
	const resolve = createRequire(join(root, "package.json")).resolve;
	const theme = themeOf(root, out);
	return showcase({
		css: [fsUrl(resolve("spacefn/ui/kit.css")), ...(theme ? [fsUrl(theme)] : [])],
		client: fsUrl(resolve("spacefn/ui/client")),
	}).toString();
};

const serve = (dev: ViteDevServer, root: () => string, out: () => string) => {
	dev.middlewares.use((req, res, next) => {
		const path = (req.url ?? "").split("?")[0];
		if (path === ICON_SPRITE) {
			const sprite = async () =>
				iconSprite([
					...(await iconNamesUsed(join(root(), "app"))),
					...iconsDrawn(showcasePage(root(), out())),
				]);
			void sprite().then((svg) => {
				res.setHeader("content-type", "image/svg+xml");
				res.setHeader("cache-control", "no-cache");
				res.end(svg);
			}, next);
			return;
		}
		if (path !== SHOWCASE_PATH) return next();
		void dev.transformIndexHtml(SHOWCASE_PATH, showcasePage(root(), out())).then((body) => {
			res.setHeader("content-type", "text/html; charset=utf-8");
			res.end(body);
		}, next);
	});
};

/** Serves the sprite and `/ui` in dev, and writes the sprite into the client build. */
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
			fileName: ICON_SPRITE.slice(1),
			source: await appSprite(app.root),
		});
	},
});
