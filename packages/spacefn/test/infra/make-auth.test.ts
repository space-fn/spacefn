import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

import { backTo } from "../../../../examples/mini-shopify/modules/users/visit.ts";
import { AUTH_TEMPLATES } from "../../src/infra/make/auth-templates.ts";
import { makeAuth, MIGRATION_TEMPLATE } from "../../src/infra/make/auth.ts";

const EXAMPLE = join(import.meta.dirname, "../../../../examples/mini-shopify");
const TEMPLATES_FILE = join(import.meta.dirname, "../../src/infra/make/auth-templates.ts");

/** mini-shopify's users module is the source of the templates, `platform` its `{{db}}`, `PlatformDb` its `{{Db}}` and `Shops` its `{{app}}`. */
const SOURCES = [
	"modules/users/models.ts",
	"modules/users/tokens.ts",
	"modules/users/users.ts",
	"modules/users/jobs.ts",
	"modules/users/mail.ts",
	"modules/users/api.ts",
	"modules/users/api.server.ts",
	"modules/users/visit.ts",
	"modules/users/users.test.ts",
	"config/auth.ts",
	"app/routes/login.ts",
	"app/routes/register.ts",
	"app/routes/forgot-password.ts",
	"app/routes/reset-password/[token].ts",
	"app/routes/verify-email/[token].ts",
];

const fromExample = (): Record<string, string> => {
	const migrations = join(EXAMPLE, "database/platform/migrations");
	const migration = readdirSync(migrations).find((file) => file.endsWith("_create_users.ts"))!;
	const read = (path: string) =>
		readFileSync(join(EXAMPLE, path), "utf8")
			.replaceAll("PlatformDb", "{{Db}}")
			.replaceAll("platform", "{{db}}")
			.replaceAll("Shops", "{{app}}");
	return {
		...Object.fromEntries(SOURCES.map((path) => [path, read(path)])),
		[MIGRATION_TEMPLATE]: read(relative(EXAMPLE, join(migrations, migration))),
	};
};

const render = (templates: Record<string, string>) =>
	`// Generated from examples/mini-shopify by test/infra/make-auth.test.ts: run it with
// UPDATE_TEMPLATES=1 after changing those files. \`space make:auth\` writes these.
export const AUTH_TEMPLATES: Readonly<Record<string, string>> = ${JSON.stringify(templates, null, "\t")};\n`;

describe("space make:auth", () => {
	it("writes what mini-shopify's users module is", () => {
		const expected = fromExample();
		if (process.env.UPDATE_TEMPLATES) writeFileSync(TEMPLATES_FILE, render(expected));
		expect(AUTH_TEMPLATES).toEqual(expected);
	});

	// The templates are mini-shopify's module, checked above, so its backTo is the one apps get.
	it("sends a signed-in visitor back only to a path on this site", () => {
		for (const to of [
			"//evil.test",
			"/\\evil.test",
			"/\\/evil.test",
			"/\t/evil.test",
			"/\n/evil.test",
			"https://evil.test",
			"",
			undefined,
		])
			expect(backTo(to)).toBe("/");
		expect(backTo("/shops/1?tab=orders#top")).toBe("/shops/1?tab=orders#top");
	});

	it("writes the module for the database, and never overwrites", async () => {
		const root = mkdtempSync(join(tmpdir(), "make-auth-"));
		mkdirSync(join(root, "database/main/migrations"), { recursive: true });
		mkdirSync(join(root, "modules/users"), { recursive: true });
		writeFileSync(join(root, "modules/users/users.ts"), "mine");
		mkdirSync(join(root, "infra"));
		writeFileSync(join(root, "infra/app.ts"), 'export const Store = App.make("store", {});');
		const now = new Date(Date.UTC(2027, 0, 2, 3, 4, 5));

		const result = await makeAuth(root, { now });
		expect(result.db).toBe("main");
		expect(result.skipped).toEqual(["modules/users/users.ts"]);
		expect(result.written).toContain("database/main/migrations/2027_01_02_030405_create_users.ts");
		expect(readFileSync(join(root, "modules/users/users.ts"), "utf8")).toBe("mine");
		expect(readFileSync(join(root, "modules/users/models.ts"), "utf8")).toContain(
			'import { Main } from "#infra/db.ts";',
		);
		expect(readFileSync(join(root, "modules/users/users.test.ts"), "utf8")).toContain(
			'import { Store } from "#infra/app.ts";',
		);
		expect(result.nextSteps).toContain("Auth.session({ user: User, tokens: true })");

		const again = await makeAuth(root, { now: new Date() });
		expect(again.written).toEqual([]);
		expect(existsSync(join(root, "app/routes/login.ts"))).toBe(true);
	});

	it("writes a Bun app's test against app/entry.ts, and its Resources in config/", async () => {
		const root = mkdtempSync(join(tmpdir(), "make-auth-"));
		mkdirSync(join(root, "database/main/migrations"), { recursive: true });
		const result = await makeAuth(root);
		expect(result.written).toContain("config/auth.ts");
		expect(readFileSync(join(root, "modules/users/users.test.ts"), "utf8")).toContain(
			'import entry from "../../app/entry.ts";',
		);
		expect(readFileSync(join(root, "modules/users/jobs.ts"), "utf8")).toContain("#config/auth.ts");
		expect(result.nextSteps).toContain("export const AppKey = Crypt.Key;");
	});

	it("writes a Cloudflare app's Resources in infra/", async () => {
		const root = mkdtempSync(join(tmpdir(), "make-auth-"));
		mkdirSync(join(root, "database/main/migrations"), { recursive: true });
		mkdirSync(join(root, "infra"));
		writeFileSync(join(root, "infra/app.ts"), 'export const Store = App.make("store", {});');
		const result = await makeAuth(root);
		expect(result.written).toContain("infra/auth.ts");
		expect(readFileSync(join(root, "modules/users/jobs.ts"), "utf8")).toContain("#infra/auth.ts");
		expect(readFileSync(join(root, "modules/users/users.test.ts"), "utf8")).toContain(
			"testApp(Store, {",
		);
	});

	it("puts the Pages in the App's folder when the Stack has several Apps", async () => {
		const root = mkdtempSync(join(tmpdir(), "make-auth-"));
		mkdirSync(join(root, "database/main/migrations"), { recursive: true });
		for (const app of ["web", "admin"]) {
			mkdirSync(join(root, "app", app), { recursive: true });
			writeFileSync(join(root, "app", app, "entry.ts"), "");
		}
		mkdirSync(join(root, "infra"));
		writeFileSync(
			join(root, "infra/app.ts"),
			'export const Admin = App.make("admin", {});\nexport const Web = App.make("web", {});',
		);
		await expect(makeAuth(root)).rejects.toThrow("--app: ");
		await expect(makeAuth(root, { app: "shop" })).rejects.toThrow("app/shop/entry.ts");

		const result = await makeAuth(root, { app: "web" });
		expect(result.written).toContain("app/web/routes/login.ts");
		expect(existsSync(join(root, "app/routes"))).toBe(false);
		expect(readFileSync(join(root, "modules/users/models.ts"), "utf8")).toContain(
			'import { Main } from "#infra/db.ts";',
		);
		expect(readFileSync(join(root, "modules/users/users.test.ts"), "utf8")).toContain(
			'import { Web } from "#infra/app.ts";',
		);
		expect(result.nextSteps).toContain("app/web/entry.ts");
	});

	it("asks which database when there are several", async () => {
		const root = mkdtempSync(join(tmpdir(), "make-auth-"));
		mkdirSync(join(root, "database/a"), { recursive: true });
		mkdirSync(join(root, "database/b"), { recursive: true });
		await expect(makeAuth(root)).rejects.toThrow("--db: a, b");
		await expect(makeAuth(root, { db: "c" })).rejects.toThrow("database/c/");
		expect((await makeAuth(root, { db: "b" })).db).toBe("b");
	});
});
