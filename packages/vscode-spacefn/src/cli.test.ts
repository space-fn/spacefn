import * as path from "node:path";

import { describe, expect, test } from "vitest";

import {
	MAKERS,
	appRootOf,
	makeArgs,
	migrateArgs,
	migrationDb,
	packageManager,
	spaceLine,
} from "./cli";

const fsOf = (files: Record<string, string>) => ({
	exists: (f: string) => f in files,
	read: (f: string) => files[f]!,
});

describe("packageManager", () => {
	test("prefers the packageManager field, then a lockfile, walking up", () => {
		const a = fsOf({
			"/repo/package.json": '{"packageManager":"pnpm@10.0.0"}',
			"/repo/yarn.lock": "",
		});
		expect(packageManager("/repo/apps/web", a.exists, a.read)).toBe("pnpm");
		const b = fsOf({ "/repo/apps/web/package.json": "{}", "/repo/bun.lock": "" });
		expect(packageManager("/repo/apps/web", b.exists, b.read)).toBe("bun");
		const c = fsOf({});
		expect(packageManager("/repo", c.exists, c.read)).toBe("npm");
	});
});

describe("spaceLine", () => {
	test("runs the project's own space, never npx, quoting what needs it", () => {
		expect(spaceLine("pnpm", ["migrate", "--pretend"])).toBe("pnpm exec space migrate --pretend");
		expect(spaceLine("yarn", ["route:list"])).toBe("yarn space route:list");
		expect(spaceLine("bun", ["gen"])).toBe("bun x space gen");
		expect(spaceLine("npm", ["make:page", "orders/[id]"])).toBe(
			"npm exec -- space make:page 'orders/[id]'",
		);
		for (const pm of ["pnpm", "yarn", "bun", "npm"] as const)
			expect(spaceLine(pm, ["check"])).not.toContain("npx");
	});
});

describe("makeArgs and migrateArgs", () => {
	const maker = (name: string) => MAKERS.find((m) => m.name === name)!;
	test("pass the answer as the argument, or as --from for a theme", () => {
		expect(makeArgs(maker("model"), "Order")).toEqual(["make:model", "Order"]);
		expect(makeArgs(maker("auth"))).toEqual(["make:auth"]);
		expect(makeArgs(maker("theme"), "https://x")).toEqual(["make:theme", "--from", "https://x"]);
	});

	test("build migrate, pretend, seed and fresh", () => {
		expect(migrateArgs()).toEqual(["migrate"]);
		expect(migrateArgs({ db: "shop", pretend: true })).toEqual([
			"migrate",
			"--db",
			"shop",
			"--pretend",
		]);
		expect(migrateArgs({ seed: true })).toEqual(["migrate", "--seed"]);
		expect(migrateArgs({ fresh: true, seed: true })).toEqual(["migrate:fresh", "--seed"]);
	});
});

describe("appRootOf and migrationDb", () => {
	test("find the innermost App and a migration's database", () => {
		const roots = ["/w", "/w/examples/shop"];
		expect(appRootOf("/w/examples/shop/app/page.ts", roots)).toBe("/w/examples/shop");
		expect(appRootOf("/other/x.ts", roots)).toBeUndefined();
		const file = path.join("/w", "database", "shop", "migrations", "2026_create.ts");
		expect(migrationDb(file)).toBe("shop");
		expect(migrationDb("/w/database/shop/seed.ts")).toBeUndefined();
		// A folder name no database can have never reaches the terminal.
		for (const name of ["a&calc", "x y", "$(id)", "Shop", "a;b"])
			expect(migrationDb(path.join("/w", "database", name, "migrations", "1.ts"))).toBeUndefined();
	});
});
