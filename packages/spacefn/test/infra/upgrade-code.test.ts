import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { migrate, migrateSource } from "../../src/infra/upgrade-code.ts";

describe("migrateSource", () => {
	it("moves page names, with the html helpers, to spacefn/datastar", () => {
		expect(
			migrateSource('import { action, Datastar, html, page, redirect, route } from "spacefn";'),
		).toBe(
			'import { route } from "spacefn";\nimport { action, Datastar, html, page, redirect } from "spacefn/datastar";',
		);
	});

	it("rewrites the whole import when everything moves", () => {
		expect(migrateSource("import { html, js } from 'spacefn'")).toBe(
			"import { html, js } from 'spacefn/datastar'",
		);
	});

	it("keeps type-only imports, aliases and multi-line lists", () => {
		expect(
			migrateSource('import type {\n\tPageContext as Ctx,\n\tSpaceManifest,\n} from "spacefn";'),
		).toBe(
			'import type { SpaceManifest } from "spacefn";\nimport type { PageContext as Ctx } from "spacefn/datastar";',
		);
		expect(migrateSource('import { type Page, route } from "spacefn";')).toBe(
			'import { route } from "spacefn";\nimport { type Page } from "spacefn/datastar";',
		);
	});

	it("leaves imports without moved names alone, and is idempotent", () => {
		const source =
			'import { html, route } from "spacefn";\nimport { page } from "spacefn/datastar";';
		expect(migrateSource(source)).toBe(source);
	});
});

describe("space upgrade:code", () => {
	it("rewrites the app's code files, not node_modules or .space", async () => {
		const root = await mkdtemp(join(tmpdir(), "space-migrate-"));
		try {
			const old = 'import { page } from "spacefn";\n';
			for (const dir of ["app/routes", "node_modules/x", ".space"])
				await mkdir(join(root, dir), { recursive: true });
			await writeFile(join(root, "app/routes/index.ts"), old);
			await writeFile(join(root, "app/README.md"), old);
			await writeFile(join(root, "node_modules/x/index.ts"), old);
			await writeFile(join(root, ".space/routes.ts"), old);

			expect(await migrate(root)).toEqual(["app/routes/index.ts"]);
			expect(await readFile(join(root, "app/routes/index.ts"), "utf8")).toBe(
				'import { page } from "spacefn/datastar";\n',
			);
			expect(await migrate(root)).toEqual([]);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});
});
