import type { AnalyzedQuery } from "../sql/index.ts";
import { pascalName } from "./names.ts";
import { SQL_TYPE, type PlannedDb } from "./plan.ts";
import { GENERATED } from "./render-manifest.ts";

const TS_TYPE: Record<string, string> = {
	string: "string",
	number: "number",
	boolean: "boolean",
	bytes: "Uint8Array",
	unknown: "unknown",
};

const tsType = (type: string, nullable: boolean) => {
	const base = TS_TYPE[type] ?? "unknown";
	return nullable && base !== "unknown" ? `${base} | null` : base;
};

/** A declared `@param` type, e.g. `string?`. Planning has already checked it. */
const paramType = (declared: string | undefined) => {
	const match = declared ? SQL_TYPE.exec(declared) : null;
	return match ? tsType(match[1] as string, match[2] === "?") : "unknown";
};

/** `todos.markDone` gives `TodosMarkDone`, for its `Params` and `Row` types. */
const pascal = (name: string) =>
	name
		.split(".")
		.map((part) => part.charAt(0).toUpperCase() + part.slice(1))
		.join("");

/** An object key: `addTodo`, or `"todos.markDone"` for a query in a folder. */
const key = (name: string) => (name.includes(".") ? JSON.stringify(name) : name);
const str = JSON.stringify;

/** Parameters used only inside `-- case` arms may be left out. */
const optionalParams = (query: AnalyzedQuery) => {
	const always = new Set(query.parts.filter((p) => p.gate === null).flatMap((p) => p.paramNames));
	return new Set(query.paramNames.filter((name) => !always.has(name)));
};

const renderTypes = (query: AnalyzedQuery) => {
	const base = pascal(query.name);
	const optional = optionalParams(query);
	const params = [...new Set(query.paramNames)].map(
		(name) =>
			`\treadonly ${name}${optional.has(name) ? "?" : ""}: ${paramType(query.paramTypes[name])};`,
	);
	const columns = query.columns.map((c) => `\treadonly ${c.name}: ${tsType(c.type, c.nullable)};`);
	return [
		params.length
			? `export interface ${base}Params {\n${params.join("\n")}\n}`
			: `export type ${base}Params = Record<string, never>;`,
		...(query.mode === "exec" ? [] : [`export interface ${base}Row {\n${columns.join("\n")}\n}`]),
	];
};

/** Column types for decoding rows, in `@param` syntax: `{ id: "number", note: "string?" }`. */
const columnMap = (query: AnalyzedQuery) => {
	const entries = query.columns.map(
		(c) => `${str(c.name)}: ${str(c.type + (c.nullable ? "?" : ""))}`,
	);
	return entries.length ? `{ ${entries.join(", ")} }` : "{}";
};

const renderQuery = (query: AnalyzedQuery) => {
	const parts = query.parts.map(
		(p) => `\t\t\t{ sql: ${str(p.sql)}, params: ${str(p.paramNames)}, gate: ${str(p.gate)} },`,
	);
	return [
		`\t${key(query.name)}: {`,
		`\t\tmode: ${str(query.mode)},`,
		`\t\tcolumns: ${columnMap(query)},`,
		"\t\tparts: [",
		...parts,
		"\t\t],",
		"\t},",
	];
};

/** Each table's columns as the migrations leave them, which a Model's fields are checked against. */
const renderTables = (db: PlannedDb) => {
	const tables = Object.entries(db.snapshot.tables).map(([table, { columns }]) => {
		const cols = columns.map((c) => `${key(c.name)}: ${str(c.type + (c.nullable ? "?" : ""))}`);
		return `\t${key(table)}: { ${cols.join("; ")} };`;
	});
	return tables.length
		? ["export interface Tables {", ...tables, "}"]
		: ["export interface Tables {}"];
};

/** The service class name of a database: `main` gives `MainDb`. */
export const dbClassName = (name: string): string => `${pascalName(name)}Db`;

/**
 * Source of `.space/db/<name>.ts`: the migrations, each query's SQL parts and
 * `Params` / `Row` types, and the database's service class (`MainDb`), which
 * is also the default export the runtime reads.
 */
export const renderDb = (db: PlannedDb): string => {
	const migrations = db.migrations.map(
		(m) =>
			`\t{ id: ${str(m.id)}, sql: ${str(m.sql)}${m.transaction === false ? ", transaction: false" : ""} },`,
	);
	const map = db.queries.map(
		(q) =>
			`\t${key(q.name)}: { params: ${pascal(q.name)}Params; row: ${q.mode === "exec" ? "never" : `${pascal(q.name)}Row`}; mode: ${str(q.mode)} };`,
	);
	const className = dbClassName(db.name);
	return [
		GENERATED,
		'import { database } from "spacefn/internal/runtime";',
		"",
		...db.queries.flatMap(renderTypes).flatMap((block) => [block, ""]),
		`export const name = ${str(db.name)};`,
		`export const driver = ${str(db.driver)};`,
		`export const migrateOn = ${str(db.migrateOn)};`,
		"",
		"export const migrations = [",
		...migrations,
		"] as const;",
		"",
		"export const queries = {",
		...db.queries.flatMap(renderQuery),
		"} as const;",
		"",
		"export interface Queries {",
		...map,
		"}",
		"",
		...renderTables(db),
		"",
		...(db.driver === "d1"
			? [
					"/**",
					" * On D1, which has no transactions: write what must apply together with",
					` * \`${className}.atomic([...])\`, one batch that applies whole or not at all.`,
					" */",
				]
			: []),
		`export class ${className} extends database<${className}, Queries, typeof driver>()({ name, migrations, queries, migrateOn }) {`,
		"\t// The database Resource it is, so App.make can tell an App that uses it from its uses.",
		`\tdeclare readonly "~spacefn/resource": ${str(`database:${db.name}`)};`,
		"\t// The schema its migrations leave, so a Model that drifts from it is a type error.",
		'\tdeclare readonly "~spacefn/tables": Tables;',
		"}",
		"",
		`export default ${className};`,
		"",
	].join("\n");
};
