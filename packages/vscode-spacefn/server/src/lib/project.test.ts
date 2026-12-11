import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { findAppRoot, importedDb, resolveDb } from "./project";

const SCHEMA = fileURLToPath(
	new URL("../../../../spacefn/src/sql/schema/index.ts", import.meta.url),
);

let root: string;
const at = (file: string, body = "") => {
	const full = path.join(root, file);
	mkdirSync(path.dirname(full), { recursive: true });
	writeFileSync(full, body);
	return full;
};

beforeEach(() => {
	root = mkdtempSync(path.join(tmpdir(), "spacefn-vscode-"));
	at("package.json", JSON.stringify({ name: "app", dependencies: { spacefn: "^0.11.0" } }));
	mkdirSync(path.join(root, "database/main/migrations"), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("resolveDb", () => {
	it("finds the app root: the nearest package.json that depends on spacefn", () => {
		expect(findAppRoot(at("app/routes/users/[id].ts"))).toBe(root);
		// A package.json without spacefn, such as one in a subfolder, isn't the app.
		at("app/routes/legacy/package.json", JSON.stringify({ name: "legacy" }));
		expect(findAppRoot(at("app/routes/legacy/x.ts"))).toBe(root);
		expect(findAppRoot(path.join(tmpdir(), "elsewhere", "x.ts"))).toBeNull();
	});

	it("uses the database whose queries/ holds the file", () => {
		mkdirSync(path.join(root, "database/audit"), { recursive: true });
		expect(resolveDb(at("database/audit/queries/list.sql"))?.targetDb).toBe(
			path.join(root, "database/audit"),
		);
	});

	it("uses the only database for any app file, skipping _drafts", () => {
		mkdirSync(path.join(root, "database/_draft"), { recursive: true });
		expect(resolveDb(at("app/routes/index.ts"))).toEqual({
			dbDir: path.join(root, "database"),
			targetDb: path.join(root, "database/main"),
		});
	});

	it("follows the #config/db.ts import when there are several", () => {
		mkdirSync(path.join(root, "database/audit"), { recursive: true });
		mkdirSync(path.join(root, "config"), { recursive: true });
		writeFileSync(
			path.join(root, "config/db.ts"),
			'export const Main = Database.make("main", {});\nexport const Audit = Database.make("audit", {});\n',
		);
		const file = at("lib/report.ts");
		expect(resolveDb(file, "")).toBeNull();
		expect(resolveDb(file, 'import { Audit } from "#config/db.ts";')?.targetDb).toBe(
			path.join(root, "database/audit"),
		);
		const declared = new Map([["Main", "main"]]);
		expect(importedDb("import { x, Main } from '#infra/db';", declared)).toBe("main");
		expect(importedDb('import { Main } from "spacefn/assets";', declared)).toBeNull();
	});
});

describe("embedded SQL in app files", () => {
	it("checks sql`` templates against the database, but not ones built with sql()", async () => {
		const { TextDocument } = await import("vscode-languageserver-textdocument");
		const { validateEmbedded } = await import("../diagnostics/embedded");
		at(
			"database/main/migrations/2026_01_01_000000_todos.ts",
			`import { Migration } from ${JSON.stringify(SCHEMA)};
export default Migration.make((schema) => schema.create("todos", (t) => { t.id(); t.text("title").nullable(); }));`,
		);
		const file = at("app/routes/todos.ts");
		const check = (source: string) =>
			validateEmbedded(TextDocument.create(`file://${file}`, "typescript", 1, source));
		expect(await check("sql`SELECT title FROM todos WHERE id = ${id}`")).toEqual([]);
		const [bad] = await check("sql`SELECT nope FROM todos`");
		expect(bad?.message).toContain("nope");
		expect(await check('sql`SELECT * FROM ${sql("todos")} WHERE id IN ${sql.in(ids)}`')).toEqual(
			[],
		);
	});
});
