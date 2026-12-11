import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Effect, Option } from "effect";
import * as docsPackage from "spacefn-docs";
import type { AppPlan } from "spacefn/internal/codegen";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { alchemyArgs, checkDevPort, envFileValues } from "../../src/infra/alchemy.ts";
import { checkDatabaseUrls, checkProject, formatChecks } from "../../src/infra/check.ts";
import { clean } from "../../src/infra/clean.ts";
import { describeFailure, loadStageEnv } from "../../src/infra/commands/kit.ts";
import type { DocsModule } from "../../src/infra/docs.ts";
import { addCommand, detectPackageManager } from "../../src/infra/package-manager.ts";
import { installedSpacefn, upgradePlan, upgradeSteps } from "../../src/infra/upgrade.ts";
import { fixtureApp } from "./fixture.ts";

let root: string;
beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "space-cli-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const touch = async (file: string, body = "") => {
	await mkdir(join(root, file, ".."), { recursive: true });
	await writeFile(join(root, file), body);
};

describe("alchemyArgs", () => {
	it("runs dev on your stage with .env, and deploys to prod with .env.<stage> only", async () => {
		expect(alchemyArgs(root, "dev")).toEqual(["dev", "infra/app.ts"]);
		await touch(".env");
		await touch(".env.staging");
		expect(alchemyArgs(root, "dev")).toEqual(["dev", "infra/app.ts", "--env-file", ".env"]);
		expect(alchemyArgs(root, "deploy")).toEqual(["deploy", "infra/app.ts", "--stage", "prod"]);
		expect(alchemyArgs(root, "deploy", { stage: "staging", yes: true })).toEqual([
			"deploy",
			"infra/app.ts",
			"--stage",
			"staging",
			"--env-file",
			".env.staging",
			"--yes",
			"--no-input",
		]);
	});
});

describe("envFileValues", () => {
	it("gives a deploy its stage's file, and lets the environment win", async () => {
		await writeFile(join(root, ".env"), "LOCAL=1\n");
		await writeFile(join(root, ".env.prod"), "API_KEY=from-file\nGREETING='hi there'\n");
		expect(envFileValues(root, "deploy", "prod", {})).toEqual({
			API_KEY: "from-file",
			GREETING: "hi there",
		});
		expect(envFileValues(root, "deploy", "prod", { API_KEY: "from-ci" })).toEqual({
			GREETING: "hi there",
		});
		expect(envFileValues(root, "deploy", "staging", {})).toEqual({});
	});
});

describe("loadStageEnv", () => {
	const names = ["SPACE_TEST_LOCAL", "SPACE_TEST_PROD"];
	afterEach(() => {
		for (const name of names) delete process.env[name];
	});

	it("reads .env without a stage, and only .env.<stage> with one", async () => {
		await writeFile(join(root, ".env"), "SPACE_TEST_LOCAL=local\n");
		await writeFile(join(root, ".env.prod"), "SPACE_TEST_PROD=prod\n");
		loadStageEnv(root, Option.some("prod"));
		expect(names.map((name) => process.env[name])).toEqual([undefined, "prod"]);
		delete process.env.SPACE_TEST_PROD;
		// A stage with no file of its own reads nothing: never the local values.
		loadStageEnv(root, Option.some("staging"));
		expect(names.map((name) => process.env[name])).toEqual([undefined, undefined]);
		loadStageEnv(root, Option.none());
		expect(names.map((name) => process.env[name])).toEqual(["local", undefined]);
	});
});

describe("describeFailure", () => {
	it("says what caused an error, as a database's does", () => {
		const unique = new Error("UNIQUE constraint failed: users.email");
		expect(describeFailure(new Error("Failed to execute statement", { cause: unique }))).toBe(
			"Failed to execute statement: UNIQUE constraint failed: users.email",
		);
		expect(describeFailure(new Error("Gone: no file", { cause: new Error("no file") }))).toBe(
			"Gone: no file",
		);
		const said = new Error("Failed to execute statement: SQLITE_CONSTRAINT", { cause: unique });
		expect(describeFailure(new Error("Failed to execute statement", { cause: said }))).toBe(
			"Failed to execute statement: SQLITE_CONSTRAINT: UNIQUE constraint failed: users.email",
		);
		expect(describeFailure("plain")).toBe("plain");
	});
});

describe("checkDevPort", () => {
	it("refuses a port that is taken or out of range", async () => {
		const check = (port: number) => Effect.runPromise(checkDevPort(port));
		const server = createServer();
		await new Promise<void>((done) => server.listen(0, "localhost", done));
		try {
			await expect(check((server.address() as AddressInfo).port)).rejects.toThrow("it's in use");
			await expect(check(70_000)).rejects.toThrow("isn't a port");
		} finally {
			await new Promise((done) => server.close(done));
		}
	});
});

describe("package managers", () => {
	it("follows the nearest lockfile, up through a workspace", async () => {
		expect(detectPackageManager(join(root, "app"))).not.toBe("pnpm");
		await touch("pnpm-lock.yaml");
		await touch("app/package.json", "{}");
		expect(detectPackageManager(join(root, "app"))).toBe("pnpm");
		await touch("app/bun.lock");
		expect(detectPackageManager(join(root, "app"))).toBe("bun");
		expect(addCommand("npm", ["a@1"], true)).toEqual(["npm", "install", "--save-dev", "a@1"]);
		expect(addCommand("bun", ["a@1"], false)).toEqual(["bun", "add", "a@1"]);
	});
});

describe("upgrade", () => {
	const release = {
		version: "0.12.0",
		dependencies: { alchemy: "2.0.0-beta.90" },
		peerDependencies: {
			"@alchemy.run/cloudflare": "2.0.0-beta.90",
			"@alchemy.run/docker": "2.0.0-beta.90",
			effect: "^4.2.0",
			vite: "^8.3.8",
		},
	};
	const app = {
		dependencies: { spacefn: "^0.11.0", effect: "^4.1.4" },
		devDependencies: {
			"@alchemy.run/docker": "2.0.0-beta.87",
			alchemy: "2.0.0-beta.87",
			"spacefn-docs": "0.11.0",
			vite: "^8.4.0",
			vitest: "^5.0.0",
		},
	};

	it("moves what spacefn needs, keeping pins, newer versions and the app's own choices", () => {
		expect(upgradePlan(app, release)).toEqual([
			{ field: "dependencies", name: "spacefn", from: "^0.11.0", to: "^0.12.0" },
			{ field: "dependencies", name: "effect", from: "^4.1.4", to: "^4.2.0" },
			{
				field: "devDependencies",
				name: "@alchemy.run/docker",
				from: "2.0.0-beta.87",
				to: "2.0.0-beta.90",
			},
			{ field: "devDependencies", name: "alchemy", from: "2.0.0-beta.87", to: "2.0.0-beta.90" },
			{ field: "devDependencies", name: "spacefn-docs", from: "0.11.0", to: "0.12.0" },
		]);
	});

	it("never moves an app back from a newer spacefn", () => {
		for (const spacefn of ["^0.13.0", "0.12.1-beta.2"])
			expect(upgradePlan({ dependencies: { spacefn } }, release)).toEqual([]);
		expect(upgradePlan({ dependencies: { spacefn: "0.12.0-beta.10" } }, release)).toHaveLength(1);
	});

	it("refuses versions it can't edit, naming them", () => {
		expect(() => upgradePlan({ dependencies: { spacefn: "catalog:" } }, release)).toThrow(
			"spacefn@catalog:",
		);
	});

	it("installs once, after npm has dropped the old versions from its tree", () => {
		expect(upgradeSteps("npm", ["spacefn", "alchemy"])).toEqual({
			before: [["npm", "uninstall", "--ignore-scripts", "spacefn", "alchemy"]],
			install: ["npm", "install"],
		});
		expect(upgradeSteps("pnpm", ["spacefn"])).toEqual({
			before: [],
			install: ["pnpm", "install", "--no-frozen-lockfile"],
		});
		expect(upgradeSteps("bun", ["spacefn"])).toEqual({ before: [], install: ["bun", "install"] });
	});
});

describe("installedSpacefn", () => {
	it("finds spacefn as published, with exports only for import", async () => {
		await touch(
			"node_modules/spacefn/package.json",
			JSON.stringify({
				name: "spacefn",
				version: "0.12.0",
				type: "module",
				exports: { ".": { types: "./dist/index.d.mts", import: "./dist/index.mjs" } },
			}),
		);
		await touch("node_modules/spacefn/dist/index.mjs", "export {};");
		expect(await installedSpacefn(root)).toMatchObject({ version: "0.12.0" });
	});
});

describe("docs", () => {
	it("loads with the API spacefn expects of spacefn-docs", () => {
		// spacefn imports it at runtime only, so this keeps the two in step.
		const docs: DocsModule = docsPackage;
		expect(typeof docs.serve).toBe("function");
	});
});

describe("clean", () => {
	it("removes generated files and builds, never local data", async () => {
		for (const file of [
			".space/manifest.ts",
			".space/db/main.ts",
			".space/data/main.db",
			"dist/server/index.js",
		])
			await touch(file);
		expect(await clean(root)).toEqual([".space/db", ".space/manifest.ts", "dist"]);
		expect(existsSync(join(root, "dist"))).toBe(false);
		expect(await readdir(join(root, ".space"))).toEqual(["data"]);
		expect(await clean(join(root, "missing"))).toEqual([]);
	});
});

describe("space check", () => {
	it("checks the app, .space/, the provider and the env", async () => {
		const app = await fixtureApp("services-cloudflare");
		try {
			const checks = await checkProject(app.root);
			const text = formatChecks(checks);
			expect(text).toContain("✓ infra/app.ts and app/ check out (services on cloudflare)");
			expect(text).toContain("✓ .space/ is up to date");
			expect(text).toContain("✓ alchemy and @alchemy.run/cloudflare are installed");
			expect(text).toContain("✓ .alchemy/ is in .gitignore");
			// The fixture's .env doesn't exist, so GREETING is missing.
			expect(text).toMatch(/! Env variables don't read in dev .*Greeting/);
			// A stage reads .env.<stage>, as its deploy does, and a missing variable fails the check.
			await writeFile(join(app.root, ".env.prod"), "GREETING=hi\n");
			const staged = await checkProject(app.root, "prod");
			expect(staged.at(-1)).toMatchObject({ level: "fail" });
			expect(staged.at(-1)!.message).toMatch(/for stage prod \(set them in \.env\.prod.*ApiKey/);
			expect(staged.at(-1)!.message).not.toContain("Greeting");
			await writeFile(join(app.root, ".env.prod"), "GREETING=hi\nAPI_KEY=k\n");
			expect(formatChecks(await checkProject(app.root, "prod"))).toContain(
				"✓ The env variables the Apps use read from .env.prod and the environment",
			);
		} finally {
			await app.cleanup();
		}
	});

	it("checks an app in config/ without Alchemy or Docker", async () => {
		const app = await fixtureApp("starter");
		try {
			const text = formatChecks(await checkProject(app.root));
			expect(text).toContain("✓ config/ and app/ check out (starter on bun)");
			expect(text).toContain("✓ .space/ is up to date");
			expect(text).not.toMatch(/alchemy|Docker/i);
		} finally {
			await app.cleanup();
		}
	});

	it("asks a libSQL database on Cloudflare for its URL", () => {
		const db = { name: "main", driver: "libsql", open: "startup", binding: "DB_MAIN" };
		const plan = (platform: string, driver = "libsql") =>
			({ name: "web", platform, db: [{ ...db, driver }] }) as unknown as AppPlan;
		expect(checkDatabaseUrls([plan("bun")], {})).toBeUndefined();
		expect(checkDatabaseUrls([plan("cloudflare", "d1")], {})).toBeUndefined();
		expect(checkDatabaseUrls([plan("cloudflare")], {})).toMatchObject({
			level: "warn",
			message: expect.stringMatching(/needs its URL.*\.env .*DB_MAIN_URL.*driver: "d1"/),
		});
		expect(checkDatabaseUrls([plan("cloudflare")], {}, "prod")).toMatchObject({
			level: "fail",
			message: expect.stringContaining(".env.prod"),
		});
		expect(
			checkDatabaseUrls([plan("cloudflare")], { DB_MAIN_URL: "libsql://main.turso.io" }),
		).toMatchObject({ level: "ok" });
	});

	it("fails readably when there is no app", async () => {
		const checks = await checkProject(root);
		expect(checks.at(-1)).toMatchObject({ level: "fail" });
		expect(checks.at(-1)!.message).toContain("No app/, config/ or infra/app.ts found");
	});
});
