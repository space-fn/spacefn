import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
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
