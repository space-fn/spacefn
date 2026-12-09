/// <reference types="node" />
// Renders spacefn's docs into modules/docs/pages.gen.js, and writes app/public/: the reader's
// styles, script and search index, and the brand's icons.
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { contentDir, renderSite, version } from "spacefn-docs";

import { head, NAME } from "../modules/docs/head.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const brand = join(root, "..", "docs", "brand");
const reader = join(
	dirname(createRequire(import.meta.url).resolve("spacefn-docs")),
	"..",
	"assets",
);
const publicDir = join(root, "app", "public");

const started = performance.now();
const site = await renderSite({ dir: contentDir, name: NAME, version, logo: "/logo.svg", head });

const pages = Object.fromEntries(
	site.pages.map(({ path, title, description, html, markdown }) => [
		path,
		{ title, description, html, markdown },
	]),
);
writeFileSync(
	join(root, "modules", "docs", "pages.gen.js"),
	`// Written by scripts/prerender.ts; don't edit.\nexport const pages = ${JSON.stringify(pages)};\n`,
);

mkdirSync(join(publicDir, "_"), { recursive: true });
writeFileSync(join(publicDir, "_", "search.json"), JSON.stringify(site.search));
for (const file of ["reader.css", "reader.js"])
	copyFileSync(join(reader, file), join(publicDir, "_", file));
for (const [from, to] of [
	["spacefn-app-icon-rounded.svg", "logo.svg"],
	["favicon.svg", "favicon.svg"],
	["favicon.ico", "favicon.ico"],
	["png/apple-touch-icon-180.png", "apple-touch-icon.png"],
	["png/spacefn-app-icon-rounded-512.png", "og.png"],
])
	copyFileSync(join(brand, from), join(publicDir, to));

console.log(
	`prerendered ${site.pages.length} pages in ${Math.round(performance.now() - started)} ms`,
);
