import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";

import { spacefnFile } from "../../src/infra/vite-kit.ts";

// Published, spacefn exports most files for `import` only, which require.resolve can't see.
describe("spacefnFile", () => {
	let root = "";
	beforeAll(async () => {
		root = await mkdtemp(join(tmpdir(), "space-file-"));
		const pkg = join(root, "node_modules/spacefn");
		await mkdir(pkg, { recursive: true });
		await writeFile(
			join(pkg, "package.json"),
			JSON.stringify({
				name: "spacefn",
				type: "module",
				exports: {
					"./ui/client": { types: "./dist/kit/client.d.mts", import: "./dist/kit/client.mjs" },
					"./ui/kit.css": "./dist/kit/kit.css",
				},
			}),
		);
	});
	afterAll(() => rm(root, { recursive: true, force: true }));

	it("finds an import-only export and a plain one of an installed spacefn", () => {
		const file = spacefnFile(root);
		expect(file("spacefn/ui/client")).toMatch(/node_modules\/spacefn\/dist\/kit\/client\.mjs$/);
		expect(file("spacefn/ui/kit.css")).toMatch(/node_modules\/spacefn\/dist\/kit\/kit\.css$/);
		expect(() => file("spacefn/nope")).toThrow("spacefn does not export spacefn/nope");
	});
});
