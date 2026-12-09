import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, test } from "vitest";

import { renderSite } from "../src/index.ts";

const docs = (files: Record<string, string>) => {
	const dir = mkdtempSync(join(tmpdir(), "space-docs-site-"));
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(dirname(join(dir, path)), { recursive: true });
		writeFileSync(join(dir, path), text);
	}
	return dir;
};

describe("renderSite", async () => {
	const site = await renderSite({
		dir: docs({
			"index.md": "# Intro\n\nBuild apps. See [routes](2-guides/1-routes.md#files).\n",
			"2-guides/index.md": "---\ndescription: How to build things.\n---\n# Guides\n",
			"2-guides/1-routes.md": "# Routes\n\n## Files\n\nBack [home](../index.md).\n",
			"3-notes/a.md": "# A\n",
		}),
		name: "spacefn",
		logo: "/logo.svg",
		head: ({ path, description }) =>
			`<link rel="canonical" href="https://x.dev${path}">${description}`,
	});
	const page = (path: string) => site.pages.find((p) => p.path === path)!;

	test("gives each page a clean URL, and a folder without an index its cards", () => {
		expect(site.pages.map((p) => p.path).sort()).toEqual([
			"/",
			"/guides",
			"/guides/routes",
			"/notes",
			"/notes/a",
		]);
		expect(page("/notes").html).toContain('href="/notes/a"');
	});

	test("rewrites links between pages to those URLs", () => {
		expect(page("/").html).toContain('href="/guides/routes#files"');
		expect(page("/guides/routes").html).toContain('href="/"');
	});

	test("describes each page, and adds the head markup without live reload", () => {
		expect(page("/").description).toBe("Build apps. See routes.");
		expect(page("/guides").description).toBe("How to build things.");
		const html = page("/guides/routes").html;
		expect(html).toContain('<link rel="canonical" href="https://x.dev/guides/routes">');
		expect(html).toContain('<link rel="icon" href="/logo.svg"');
		expect(html).toContain('"live":false');
	});

	test("gives each page as Markdown, with links to the other pages' Markdown", () => {
		expect(page("/").markdown).toBe(
			"# Intro\n\nBuild apps. See [routes](/guides/routes.md#files).\n",
		);
		expect(page("/guides").markdown).toBe("# Guides\n");
		expect(page("/guides/routes").markdown).toContain("Back [home](/index.md).");
		expect(page("/notes").markdown).toBe("# Notes\n\n- [A](/notes/a.md)\n");
		expect(page("/guides/routes").html).toContain(
			'<link rel="alternate" type="text/markdown" href="/guides/routes.md">',
		);
	});

	test("indexes every page for search", () => {
		expect(site.search.map((entry) => entry.href)).toContain("/guides/routes");
	});
});

describe("renderSite under a base, with every option", async () => {
	const site = await renderSite({
		dir: docs({
			"index.md": "---\nicon: rocket\n---\n# Handbook\n\nSee [b](b.md).\n",
			"b.md":
				"---\nicon: heart-filled\ndescription: The B page.\n---\n# B\n\n```mermaid\nflowchart LR\n  a --> b\n```\n",
		}),
		name: "Handbook",
		base: "/docs/",
		theme: ":root { --primary: red; }",
		edit: (file) => `https://github.com/x/y/edit/main/docs/${file}`,
		sitemap: true,
		llms: true,
	});
	const page = (path: string) => site.pages.find((p) => p.path === path)!;
	const names = site.assets.map((asset) => asset.name);

	test("puts pages, links and the reader's files under the base", () => {
		expect(site.pages.map((p) => p.path).sort()).toEqual(["/docs", "/docs/b"]);
		const html = page("/docs").html;
		expect(html).toContain('href="/docs/b"');
		expect(html).toContain('href="/docs/_/reader.css"');
		expect(html).toContain('href="/docs/index.md"');
		expect(html).toContain("url(/docs/_/icons/outline/rocket.svg)");
		expect(page("/docs").markdown).toContain("[b](/docs/b.md)");
	});

	test("serves spacefn-diagram and the used icons itself, not from a CDN", () => {
		expect(names).toEqual([
			"reader.css",
			"reader.js",
			"search.json",
			"diagram.js",
			"diagram.css",
			"icons/outline/rocket.svg",
			"icons/filled/heart.svg",
		]);
		expect(page("/docs/b").html).toContain(
			'"diagram":{"script":"/docs/_/diagram.js","style":"/docs/_/diagram.css"}',
		);
		expect(site.pages.map((p) => p.html).join("")).not.toContain("cdn.jsdelivr.net");
		for (const asset of site.assets) if ("file" in asset) expect(existsSync(asset.file)).toBe(true);
	});

	test("inlines the theme and links each page's file to edit", () => {
		expect(page("/docs").html).toContain("<style>:root { --primary: red; }</style>");
		expect(page("/docs/b").html).toContain(
			'href="https://github.com/x/y/edit/main/docs/b.md">Edit this page',
		);
	});

	test("lists the pages for a sitemap and writes llms.txt", () => {
		expect(site.sitemap).toEqual(["/docs", "/docs/b"]);
		expect(site.llms).toBe(
			"# Handbook\n\n- [Handbook](/docs/index.md): See b.\n- [B](/docs/b.md): The B page.\n",
		);
	});
});

test("renderSite leaves out the sitemap, llms.txt, diagrams and edit links unless asked", async () => {
	const site = await renderSite({ dir: docs({ "index.md": "# A\n" }), name: "A" });
	expect(site.sitemap).toBeUndefined();
	expect(site.llms).toBeUndefined();
	expect(site.assets.map((asset) => asset.name)).toEqual([
		"reader.css",
		"reader.js",
		"search.json",
	]);
	expect(site.pages[0]!.html).not.toContain("Edit this page");
});
