import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { migrate, migrateSource } from "../../src/infra/upgrade-code.ts";

describe("migrateSource", () => {
	it("moves each name to where it is now", () => {
		expect(
			migrateSource('import { Datastar, html, NotFound, redirect, Role, route } from "spacefn";'),
		).toBe(
			[
				'import { redirect, route } from "spacefn";',
				'import { Datastar } from "spacefn/datastar";',
				'import { html } from "spacefn/html";',
				'import { NotFound } from "spacefn/errors";',
				'import { Role } from "spacefn/ui";',
			].join("\n"),
		);
	});

	it("moves the html helpers and redirect out of spacefn/datastar, and the errors out of spacefn/ui", () => {
		expect(migrateSource('import { Datastar, html, redirect } from "spacefn/datastar";')).toBe(
			'import { Datastar } from "spacefn/datastar";\nimport { html } from "spacefn/html";\nimport { redirect } from "spacefn";',
		);
		expect(migrateSource('import { NotFound, Query } from "spacefn/ui";')).toBe(
			'import { Query } from "spacefn/ui";\nimport { NotFound } from "spacefn/errors";',
		);
	});

	it("rewrites the whole import when everything moves", () => {
		expect(migrateSource("import { html, js } from 'spacefn'")).toBe(
			"import { html, js } from 'spacefn/html'",
		);
	});

	it("renames BlobObject to Blob, keeping the old name as an alias", () => {
		expect(migrateSource('import { Bucket, type BlobObject } from "spacefn";')).toBe(
			'import { Bucket, type Blob as BlobObject } from "spacefn";',
		);
	});

	it("renames RateLimiterError to RateLimitStoreError", () => {
		expect(migrateSource('import { RateLimit, RateLimiterError } from "spacefn";')).toBe(
			'import { RateLimit, RateLimitStoreError as RateLimiterError } from "spacefn";',
		);
	});

	it("renames the kit paths, keeping a renamed name as an alias", () => {
		expect(
			migrateSource('import "spacefn/ui/kit.css";\nimport { toast } from "spacefn/ui/client";'),
		).toBe('import "spacefn/kit.css";\nimport { showToast as toast } from "spacefn/kit/client";');
		expect(migrateSource('import { button } from "spacefn/ui/html";')).toBe(
			'import { button } from "spacefn/kit/html";',
		);
	});

	it("keeps type-only imports, aliases and multi-line lists", () => {
		expect(
			migrateSource('import type {\n\tPageContext as Ctx,\n\tSpaceManifest,\n} from "spacefn";'),
		).toBe(
			'import type { SpaceManifest } from "spacefn";\nimport type { PageContext as Ctx } from "spacefn/datastar";',
		);
		expect(migrateSource('import { type HtmlValue, route } from "spacefn";')).toBe(
			'import { route } from "spacefn";\nimport { type HtmlValue } from "spacefn/html";',
		);
	});

	it("renames Console.command and Form.of to make", () => {
		const source =
			"export default Console.command({ run });\nconst SignUpForm = Form.of(SignUp);\n";
		expect(migrateSource(source)).toBe(
			"export default Console.make({ run });\nconst SignUpForm = Form.make(SignUp);\n",
		);
	});

	it("leaves imports without moved names alone, and is idempotent", () => {
		const source = 'import { route } from "spacefn";\nimport { html } from "spacefn/html";';
		expect(migrateSource(source)).toBe(source);
		const once = migrateSource('import { html, NotFound, route } from "spacefn";');
		expect(migrateSource(once)).toBe(once);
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
