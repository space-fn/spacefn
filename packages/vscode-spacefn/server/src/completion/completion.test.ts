import { describe, expect, test } from "vitest";
import { TextDocument } from "vscode-languageserver-textdocument";

import { findHtmlTemplateRange } from "../lib/helpers";
import { datastarCompletions } from "./datastar";
import { sqlCompletions } from "./sql";
import { sqlDirectiveCompletions } from "./sqlDirectives";
import type { CompletionDeps, SchemaInfo } from "./types";

const findSqlTemplate = () => null;

describe("sqlDirectiveCompletions", () => {
	test("offers directive keywords after --", () => {
		const text = "-- @";
		const items = sqlDirectiveCompletions(
			{ text, offset: text.length, isSqlFile: true, isJsTs: false },
			null,
			findSqlTemplate,
		);
		expect(items).not.toBeNull();
		expect(items!.map((i) => i.label)).toEqual(["-- @param", "-- @column"]);
	});

	test("offers query modes after -- :", () => {
		const text = "-- :";
		const items = sqlDirectiveCompletions(
			{ text, offset: text.length, isSqlFile: true, isJsTs: false },
			null,
			findSqlTemplate,
		);
		expect(items!.map((i) => i.label)).toEqual(["-- :one", "-- :many", "-- :exec"]);
	});

	test("returns null outside directive", () => {
		const text = "SELECT 1";
		const items = sqlDirectiveCompletions(
			{ text, offset: text.length, isSqlFile: true, isJsTs: false },
			null,
			findSqlTemplate,
		);
		expect(items).toBeNull();
	});
});

describe("sqlCompletions", () => {
	test("offers SQL keywords outside a project database", async () => {
		const deps = {
			htmlLS: {} as CompletionDeps["htmlLS"],
			cssLS: {} as CompletionDeps["cssLS"],
			customProps: new Map(),
			getSchema: async () => {
				throw new Error("schema should not be requested");
			},
			htmlService: {} as CompletionDeps["htmlService"],
		} satisfies CompletionDeps;
		const text = "SEL";
		const items = await sqlCompletions(
			deps,
			{ filePath: "/tmp/query.sql", text, offset: text.length },
			() => null,
		);

		expect(items?.some((item) => item.label === "SELECT")).toBe(true);
	});
});

describe("CompletionDeps contract", () => {
	test("injected deps shape", () => {
		const schema: SchemaInfo = { tables: ["users"], columns: new Map() };
		const deps: CompletionDeps = {
			htmlLS: {} as CompletionDeps["htmlLS"],
			cssLS: {} as CompletionDeps["cssLS"],
			customProps: new Map(),
			getSchema: async () => schema,
			htmlService: {} as CompletionDeps["htmlService"],
		};
		expect(typeof deps.getSchema).toBe("function");
	});
});

describe("sqlCompletions with a schema", () => {
	const col = (name: string) => ({ name, type: "TEXT" });
	const deps = {
		htmlLS: {} as CompletionDeps["htmlLS"],
		cssLS: {} as CompletionDeps["cssLS"],
		customProps: new Map(),
		getSchema: async () => ({
			tables: ["users", "todos"],
			columns: new Map([
				["users", [col("id"), col("email")]],
				["todos", [col("id"), col("title")]],
			]),
		}),
		htmlService: {} as CompletionDeps["htmlService"],
	} satisfies CompletionDeps;
	const labels = async (source: string) => {
		const offset = source.indexOf("|");
		const text = source.replace("|", "");
		const items = await sqlCompletions(
			deps,
			{ filePath: "/database/main/queries/q.sql", text, offset },
			() => ({ dbDir: "/database/main", targetDb: "/database/main" }),
		);
		return items!.filter((i) => i.kind === 5).map((i) => i.insertText ?? i.label);
	};

	test("a column two joined tables share is offered qualified, one per table", async () => {
		expect(await labels("SELECT i| FROM users u JOIN todos t ON t.id = u.id")).toEqual([
			"u.id",
			"t.id",
		]);
	});
	test("a column only one table has stays bare", async () => {
		expect(await labels("SELECT ti| FROM users u JOIN todos t")).toEqual(["title"]);
	});
	test("USING keeps the shared column bare", async () => {
		expect(await labels("SELECT i| FROM users JOIN todos USING (id)")).toEqual(["id"]);
	});
});

describe("datastarCompletions", () => {
	test("completes $signals declared in any html template of the file", () => {
		const text =
			'const a = html`<div data-signals="{open: false, user: {name: 1}}"></div>`;\nconst b = html`<input data-bind="email"><p data-show="$o`;';
		const doc = TextDocument.create("file:///v.ts", "typescript", 1, text);
		const offset = text.lastIndexOf("$o") + 2;
		const tpl = findHtmlTemplateRange(text, offset)!;
		const items = datastarCompletions({} as CompletionDeps, { doc, text, offset }, tpl);
		expect(items!.map((i) => i.label)).toEqual(["$open"]);
		const all = datastarCompletions({} as CompletionDeps, { doc, text, offset: offset - 1 }, tpl);
		expect(all!.map((i) => i.label)).toEqual(["$open", "$user", "$email"]);
	});
});
