import { defineConfig } from "tsdown";

// Until TypeScript 7.1 is released (it is in beta); then remove.
const suppressWarnings = ["The `tsgo` generator on TypeScript 7.0 is deprecated"];

export default defineConfig([
	// The library, for building and tests.
	{ entry: ["src/index.ts"], format: "esm", dts: true, suppressWarnings, clean: true },
	// The script docs pages load: everything bundled and minified.
	{
		entry: { browser: "src/browser.ts" },
		format: "iife",
		platform: "browser",
		minify: true,
		deps: { alwaysBundle: [/.*/], onlyBundle: false },
		outputOptions: { entryFileNames: "[name].js" },
		suppressWarnings,
	},
]);
