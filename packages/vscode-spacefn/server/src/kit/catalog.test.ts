import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";

import { describe, expect, test } from "vitest";

import { kitCache, loadKit, parseKitCss, resolveKitCss, withTheme } from "./catalog";

const repo = path.resolve(__dirname, "../../../../..");
const realKit = path.join(repo, "packages/spacefn/src/kit/kit.css");

describe("parseKitCss", () => {
	test("reads classes with nested variants and sizes, and :root tokens", () => {
		const { classes, tokens } = parseKitCss(`
			:root { --primary: oklch(0.2 0 0); --radius: 0.5rem; }
			/* .ui-commented { } */
			.ui-chip {
				&[data-variant="soft"] { color: red; }
				&[data-size='sm'], &[data-size=lg] { padding: 0; }
				& > .ui-chip-icon { width: 1em; }
			}
			.ui-badge[data-variant="outline"] { border: 1px solid; }
			@media (width > 40rem) { .ui-chip[data-variant="loud"] { color: blue; } }
		`);
		expect([...classes.keys()].sort()).toEqual(["ui-badge", "ui-chip", "ui-chip-icon"]);
		expect([...classes.get("ui-chip")!.variants]).toEqual(["soft", "loud"]);
		expect([...classes.get("ui-chip")!.sizes]).toEqual(["sm", "lg"]);
		expect([...classes.get("ui-badge")!.variants]).toEqual(["outline"]);
		expect(Object.fromEntries(tokens)).toEqual({
			"--primary": "oklch(0.2 0 0)",
			"--radius": "0.5rem",
		});
	});
});

describe("loadKit", () => {
	test("reads the real Kit through its imports, with builder docs", () => {
		const kit = loadKit(realKit);
		const button = kit.classes.get("ui-button")!;
		expect(button.variants).toEqual(
			expect.arrayContaining(["secondary", "outline", "destructive"]),
		);
		expect(button.sizes).toEqual(expect.arrayContaining(["sm", "lg"]));
		expect(button.description).toBeTruthy();
		expect(kit.tokens.get("--primary")?.source).toBe("Kit");
	});
});

describe("withTheme and kitCache", () => {
	// realpath: on macOS tmpdir() is /var/..., which module resolution reports as /private/var/...
	const app = realpathSync(mkdtempSync(path.join(tmpdir(), "kit-app-")));
	mkdirSync(path.join(app, "app"));
	writeFileSync(path.join(app, "app/theme.css"), ":root { --primary: red; --brand: blue; }");
	mkdirSync(path.join(app, "node_modules/spacefn/src/kit"), { recursive: true });
	writeFileSync(
		path.join(app, "node_modules/spacefn/src/kit/kit.css"),
		':root { --primary: black; } .ui-x[data-variant="y"] {}',
	);
	writeFileSync(
		path.join(app, "node_modules/spacefn/package.json"),
		JSON.stringify({ name: "spacefn", exports: { "./ui/kit.css": "./src/kit/kit.css" } }),
	);

	test("lets the App's theme.css set and override tokens", () => {
		const kit = withTheme(loadKit(realKit), app);
		expect(kit.tokens.get("--primary")).toEqual({
			name: "--primary",
			value: "red",
			source: path.join("app", "theme.css"),
		});
		expect(kit.tokens.get("--brand")?.value).toBe("blue");
	});

	test("resolves kit.css from the App's node_modules and caches it until forgotten", () => {
		expect(resolveKitCss(app)).toBe(path.join(app, "node_modules/spacefn/src/kit/kit.css"));
		const cache = kitCache(() => app);
		const first = cache.get(path.join(app, "app/page.ts"));
		expect(first?.classes.get("ui-x")?.variants).toEqual(["y"]);
		expect(cache.get("other")).toBe(first);
		cache.forget();
		expect(cache.get("other")).not.toBe(first);
		expect(kitCache(() => null).get("x")).toBeNull();
	});
});
