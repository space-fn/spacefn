import { cp, mkdtemp, readdir, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createBuilder } from "vite";
import { describe, expect, it } from "vitest";

const examples = fileURLToPath(new URL("../../../../examples/", import.meta.url));

const SKIP = new Set(["node_modules", ".space", ".alchemy", "dist"]);

/**
 * Builds a copy of `examples/<name>` with its own Vite config: its client CSS
 * and JS, and the manifest. A copy, since the example's own tests load its
 * `.space/` meanwhile, and a build writes it for production.
 */
const buildCopy = async (name: string) => {
	const example = join(examples, name);
	const root = await mkdtemp(join(tmpdir(), `example-${name}-`));
	await cp(example, root, { recursive: true, filter: (from) => !SKIP.has(basename(from)) });
	await symlink(join(example, "node_modules"), join(root, "node_modules"));
	const builder = await createBuilder({
		configFile: join(root, "configs", "vite.ts"),
		root,
		logLevel: "silent",
	});
	await builder.buildApp();
	return root;
};

const built = async (name: string) => {
	const root = await buildCopy(name);
	const client = join(root, "dist", "client");
	const read = async (ext: string) => {
		const files = (await readdir(join(client, "assets"))).filter((file) => file.endsWith(ext));
		return (
			await Promise.all(files.map((file) => readFile(join(client, "assets", file), "utf8")))
		).join("");
	};
	const result = {
		css: await read(".css"),
		js: await read(".js"),
		manifest: JSON.parse(await readFile(join(client, ".vite", "manifest.json"), "utf8")) as Record<
			string,
			{ readonly isEntry?: boolean }
		>,
	};
	await rm(root, { recursive: true, force: true });
	return result;
};

const builtCss = async (name: string) => (await built(name)).css;

describe("the CSS examples build", () => {
	it("tailwind: the classes from app/, modules/ and lib/, with the theme's tokens", async () => {
		const css = await builtCss("tailwind");
		// lib/ui/layout.ts, lib/ui/components.ts, modules/team/views.ts
		for (const rule of [".font-display", ".rounded-card", ".sm\\:grid-cols-2", ".text-brand-700"])
			expect(css).toContain(rule);
		expect(css).toContain("--color-brand-600:");
	}, 60_000);

	it("lightningcss: nesting, custom media from another file and light-dark(), lowered", async () => {
		const css = await builtCss("lightningcss");
		expect(css).toContain(".releases h2{");
		expect(css).toContain("@media (width<40rem){.releases time{");
		expect(css).toContain("--lightningcss-dark");
		for (const left of ["&", "@custom-media", "--narrow", "light-dark("])
			expect(css).not.toContain(left);
	}, 60_000);
});

describe("a Cloudflare client build", () => {
	it("datastar: keeps dotfiles out of the upload and gives files the security headers", async () => {
		const root = await buildCopy("datastar");
		const client = join(root, "dist", "client");
		expect(await readFile(join(client, ".assetsignore"), "utf8")).toBe(".*\n!.well-known\n");
		expect(await readFile(join(client, "_headers"), "utf8")).toBe(
			[
				"/*",
				"  x-content-type-options: nosniff",
				"  x-frame-options: SAMEORIGIN",
				"  referrer-policy: strict-origin-when-cross-origin",
				"  cross-origin-opener-policy: same-origin",
				"  x-permitted-cross-domain-policies: none",
				"  strict-transport-security: max-age=31536000; includeSubDomains",
				"",
			].join("\n"),
		);
		await rm(root, { recursive: true, force: true });
	}, 60_000);
});

describe("the AWS example builds", () => {
	it("services-aws: one Function with no native modules, and no client build", async () => {
		const root = await buildCopy("services-aws");
		const fn = join(root, "dist", "lambda", "app");
		const files = await readdir(fn);
		expect(files).toContain("index.js");
		expect(await readFile(join(fn, "package.json"), "utf8")).toContain('"type": "module"');
		// libsql's web client, not the native one the Function couldn't load.
		expect(await readFile(join(fn, "index.js"), "utf8")).not.toContain("linux-x64-gnu");
		expect(files).not.toContain("client");
		await rm(root, { recursive: true, force: true });
	}, 60_000);
});
