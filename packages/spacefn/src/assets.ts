/**
 * The `<script>` and `<link>` tags of `app/assets/` entries, by name: the
 * source files in dev, the hashed build files (with their CSS and preloads)
 * in a build. Put them in `<head>`, in the order they should load.
 *
 * ```ts
 * import { assets } from "spacefn/assets";
 *
 * html`<head>${assets("site", "main")}</head>`;
 * ```
 *
 * Under a Content Security Policy that allows scripts and styles by nonce,
 * end the names with the response's: `assets("site", { nonce })`.
 *
 * The spacefn Vite plugin (`configs/vite.ts`) replaces this module with the
 * app's own tags, so this file only runs when the plugin is missing.
 */
import type { Html } from "./html.ts";

/**
 * The app's asset entries, by name: `app/assets/main.ts` is `main`.
 * `.space/assets.d.ts` lists them, so a name that isn't one is a type error.
 */
export interface ClientEntries {}

/** The name of a file in `app/assets/`, without its extension. */
export type ClientEntry = Extract<keyof ClientEntries, string>;

/** The Effect UI app's browser entry tags, for the document around a rendered page. */
export const uiTags = (): string => {
	throw new Error(
		'spacefn/assets is provided by the spacefn Vite plugin: add plugins: [space(...)] from "spacefn/vite" to the Vite config',
	);
};

/** What may follow the names given to `assets`. */
export interface AssetsOptions {
	/** The response's Content Security Policy nonce, written on every tag. */
	readonly nonce?: string;
}

export const assets = (
	..._names: [ClientEntry, ...ClientEntry[]] | [ClientEntry, ...ClientEntry[], AssetsOptions]
): Html => {
	throw new Error(
		'spacefn/assets is provided by the spacefn Vite plugin: add plugins: [space(...)] from "spacefn/vite" to the Vite config',
	);
};
