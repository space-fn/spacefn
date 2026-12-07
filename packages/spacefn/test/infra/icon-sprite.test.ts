import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "@effect/vitest";

import { iconNamesUsed } from "../../src/infra/icons/sprite.ts";
import { appSprite } from "../../src/infra/vite-kit.ts";

const project = async (files: Record<string, string>) => {
	const root = await mkdtemp(join(tmpdir(), "space-icons-"));
	for (const [path, text] of Object.entries(files)) {
		await mkdir(join(root, path, ".."), { recursive: true });
		await writeFile(join(root, path), text);
	}
	return root;
};

describe("the icon sprite", () => {
	it("finds the icons named outside app/, as in a shared frame", async () => {
		const root = await project({
			"app/web/routes/index.ts": `Ui.icon(h, "house")`,
			"lib/ui/frame.ts": `{ icon: "layout-dashboard" }`,
			"modules/menu.ts": `{ icon: "kanban" }`,
		});
		const sprite = await appSprite(root);
		for (const name of ["house", "layout-dashboard", "kanban"])
			expect(sprite).toContain(`<symbol id="${name}"`);
	});

	it("skips dependencies, build output and dot folders", async () => {
		const root = await project({
			"node_modules/x/index.js": `"anchor"`,
			"dist/client.js": `"bike"`,
			".space/web/routes.ts": `"cable"`,
		});
		const names = await iconNamesUsed(root);
		expect(["anchor", "bike", "cable"].filter((name) => names.has(name))).toEqual([]);
	});
});
