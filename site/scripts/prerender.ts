/// <reference types="node" />
// Renders spacefn's docs into modules/docs/pages.gen.js, and writes app/public/: the reader's
// styles, script and search index, and the brand's icons.
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { contentDir, renderSite, version } from "spacefn-docs";

import { head, NAME } from "../modules/docs/head.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const brand = join(root, "..", "docs", "brand");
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

for (const asset of site.assets) {
	const to = join(publicDir, "_", asset.name);
	mkdirSync(dirname(to), { recursive: true });
	if ("file" in asset) copyFileSync(asset.file, to);
	else writeFileSync(to, asset.text);
}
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
