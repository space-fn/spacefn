import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { defineConfig, type TsdownPlugin } from "tsdown";

// Until TypeScript 7.1 is released (it is in beta); then remove.
const suppressWarnings = ["The `tsgo` generator on TypeScript 7.0 is deprecated"];

/** A CSS file with its `@import`s inlined, so a page loads one stylesheet. */
const inlineCss = (file: string): string =>
	readFileSync(file, "utf8").replace(/^@import "([^"]+)";$/gm, (_, path: string) =>
		inlineCss(join(dirname(file), path)),
	);

/** Writes `dist/diagram.css`: every type's styles in one file. */
const stylesheet: TsdownPlugin = {
	name: "diagram-css",
	generateBundle() {
		this.emitFile({
			type: "asset",
			fileName: "diagram.css",
			source: inlineCss(join(import.meta.dirname, "src/diagram.css")),
		});
	},
};

export default defineConfig([
	// The library, and the DOM runner a bundler loads (`spacefn-diagram/dom`).
	{
		entry: ["src/index.ts", "src/dom.ts"],
		format: "esm",
		dts: true,
		suppressWarnings,
		clean: true,
	},
	// The script and stylesheet docs pages load: everything bundled and minified.
	{
		entry: { browser: "src/browser.ts" },
		format: "iife",
		platform: "browser",
		minify: true,
		deps: { alwaysBundle: [/.*/], onlyBundle: false },
		outputOptions: { entryFileNames: "[name].js" },
		plugins: [stylesheet],
		suppressWarnings,
	},
]);
