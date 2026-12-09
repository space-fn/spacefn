import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { runnerImport } from "vite";

import { stubPlatform, stubs } from "../../src/infra/load-entry.ts";

// An app installs spacefn into node_modules, where Vite hands its imports to
// Node unless the stub is aliased: the real spacefn/platform throws outside Vite.
describe("entry stubs", () => {
	let root = "";
	beforeAll(async () => {
		root = await mkdtemp(join(tmpdir(), "space-stubs-"));
		const pkg = join(root, "node_modules/spacefn");
		await mkdir(pkg, { recursive: true });
		// The stub's Layer comes from the app's effect, as an app installs it.
		await symlink(await realpath("node_modules/effect"), join(root, "node_modules/effect"), "dir");
		await writeFile(
			join(pkg, "package.json"),
			JSON.stringify({
				name: "spacefn",
				type: "module",
				exports: { "./platform": "./platform.js" },
			}),
		);
		await writeFile(
			join(pkg, "platform.js"),
			'export const platform = () => { throw new Error("real platform"); };\n',
		);
		await writeFile(
			join(root, "entry.ts"),
			[
				'import { platform } from "spacefn/platform";',
				'import { WorkerEntrypoint } from "cloudflare:workers";',
				"export default { layer: platform({ resources: {} }), worker: typeof WorkerEntrypoint };",
			].join("\n"),
		);
	});
	afterAll(() => rm(root, { recursive: true, force: true }));

	it("stubs spacefn/platform and cloudflare: imports from an installed spacefn", async () => {
		const { module } = await runnerImport<{ default: { layer: unknown; worker: string } }>(
			join(root, "entry.ts"),
			{
				root,
				configFile: false,
				logLevel: "silent",
				plugins: [stubPlatform, stubs],
			},
		);
		expect(module.default.worker).toBe("function");
		expect(module.default.layer).toBeDefined();
	});
});
