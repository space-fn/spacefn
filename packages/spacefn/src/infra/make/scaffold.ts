// space make:scaffold <Model> <name:type...>: the Scaffold for one new Model, a
// starting point the App then owns. Its module (the Model, its migration, the
// Queries and Commands, the logic), its Policy and a test, built on make:module,
// make:model and make:policy. It refuses before writing anything when a file is
// there already, and lists every one, unless --force.
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { Effect, Option } from "effect";
import { Argument, Flag } from "effect/cli";
import { dbClassName } from "spacefn/internal/codegen";

import { pickFolder, testedApp } from "./auth.ts";
import {
	addImports,
	className,
	generator,
	type Import,
	makeError,
	moduleName,
	pascal,
	pickDb,
	tableName,
	words,
	type Written,
} from "./generator.ts";
import { dbOption, migrationSource, nextStamp } from "./migration.ts";
import { modelCode } from "./model.ts";
import { modelModule } from "./notification.ts";
import { policyCode } from "./policy.ts";

// Fields

/** The types a field can be, each a column helper of the migration. */
export const FIELD_TYPES = [
	"string",
	"text",
	"int",
	"number",
	"boolean",
	"date",
	"datetime",
	"json",
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

interface Mapping {
	/** The Model's field. */
	readonly model: string;
	/** The field as the pages and the Commands' payloads see it. */
	readonly view: string;
	/** The migration's column helper. */
	readonly column: string;
	/** Two values the test sends: one to create, one to update. */
	readonly samples: (label: string) => readonly [string, string];
}

const text = (label: string) =>
	[JSON.stringify(`${label} 1`), JSON.stringify(`${label} 2`)] as const;

const MAPPINGS: Readonly<Record<FieldType, Mapping>> = {
	string: { model: "Schema.String", view: "Schema.String", column: "string", samples: text },
	text: { model: "Schema.String", view: "Schema.String", column: "text", samples: text },
	int: { model: "Schema.Int", view: "Schema.Int", column: "integer", samples: () => ["1", "2"] },
	number: {
		model: "Schema.Number",
		view: "Schema.Number",
		column: "float",
		samples: () => ["1.5", "2.5"],
	},
	boolean: {
		model: "Model.Boolean",
		view: "Schema.Boolean",
		column: "boolean",
		samples: () => ["true", "false"],
	},
	// A day as `YYYY-MM-DD`.
	date: {
		model: "Schema.String",
		view: "Schema.String",
		column: "date",
		samples: () => ['"2026-01-01"', '"2026-01-02"'],
	},
	datetime: {
		model: "Schema.DateTimeUtcFromString",
		view: "Schema.DateTimeUtcFromString",
		column: "dateTime",
		samples: () => [
			'DateTime.makeUnsafe("2026-01-01T09:00:00Z")',
			'DateTime.makeUnsafe("2026-01-02T09:00:00Z")',
		],
	},
	json: {
		model: "Model.JsonFromString(Schema.Unknown)",
		view: "Schema.Unknown",
		column: "json",
		samples: () => ["{ n: 1 }", "{ n: 2 }"],
	},
};

/** The Model a `belongsTo` field points at, as its module declares it. */
export interface Related {
	readonly Model: string;
	/** Its module, or `undefined` for the scaffolded Model itself. */
	readonly module: string | undefined;
	readonly table: string;
	readonly db: string | undefined;
}

/** One `name:type` of the command line. */
export type Field =
	| {
			readonly kind: "column";
			/** camelCase, the Model's field. */
			readonly name: string;
			readonly type: FieldType;
			readonly nullable: boolean;
	  }
	| {
			readonly kind: "belongsTo";
			/** The relation: `author`, whose key is `authorId`. */
			readonly name: string;
			readonly Model: string;
			readonly nullable: boolean;
	  };

const camel = (name: string) => {
	const [first = "", ...rest] = words(name);
	return first + pascal(rest.join(" "));
};

const RESERVED = new Set(["id", "createdAt", "updatedAt"]);

/** `title:string`, `body:text?` or `author:belongsTo:User`; anything else is an error that says why. */
export const parseField = (spec: string) =>
	Effect.gen(function* () {
		const nullable = spec.endsWith("?");
		const [rawName = "", rawType = "", target, ...rest] = (
			nullable ? spec.slice(0, -1) : spec
		).split(":");
		const name = camel(rawName);
		if (!/^[a-z][A-Za-z0-9]*$/.test(name) || rest.length > 0)
			return yield* makeError(
				`${JSON.stringify(spec)} isn't a field`,
				"Write name:type, name:type? for a nullable one, or name:belongsTo:Model.",
			);
		if (rawType === "belongsTo") {
			if (target === undefined)
				return yield* makeError(
					`${JSON.stringify(spec)} doesn't name its Model`,
					`e.g. ${rawName}:belongsTo:User`,
				);
			const Model = yield* className(target, "Model");
			if (RESERVED.has(`${name}Id`))
				return yield* makeError(`${name}Id is the scaffold's own field`, "Pick another name.");
			return { kind: "belongsTo", name, Model, nullable } satisfies Field as Field;
		}
		if (RESERVED.has(name))
			return yield* makeError(
				`${name} is the scaffold's own field`,
				"Every Model it writes has id, createdAt and updatedAt: pick another name.",
			);
		if (target !== undefined || !(FIELD_TYPES as readonly string[]).includes(rawType))
			return yield* makeError(
				`${JSON.stringify(spec)}: ${JSON.stringify(rawType)} isn't a field type`,
				`The types are ${FIELD_TYPES.join(", ")}, and name:belongsTo:Model.`,
			);
		const type = rawType as FieldType;
		if (nullable && (type === "boolean" || type === "json"))
			return yield* makeError(
				`${JSON.stringify(spec)}: a ${type} field can't be nullable`,
				type === "boolean" ? "Use false for no." : "Use null inside the JSON.",
			);
		return { kind: "column", name, type, nullable } satisfies Field as Field;
	});

/** Every field, each named once. */
export const parseFields = (specs: readonly string[]) =>
	Effect.gen(function* () {
		const fields: Field[] = [];
		for (const spec of specs) fields.push(yield* parseField(spec));
		const keys = fields.map(keyOf);
		const twice = keys.filter((key, index) => keys.indexOf(key) !== index);
		if (twice.length > 0)
			return yield* makeError(
				`${[...new Set(twice)].join(", ")} named twice`,
				"Name each field once.",
			);
		return fields;
	});

/** The field's name in the Model: a relation's is its key, `authorId`. */
const keyOf = (field: Field) => (field.kind === "belongsTo" ? `${field.name}Id` : field.name);

const column = (name: string) =>
	name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`).replace(/^_/, "");

const nullOr = (schema: string, nullable: boolean) =>
	nullable ? `Schema.NullOr(${schema})` : schema;

const modelField = (field: Field) =>
	field.kind === "belongsTo"
		? `${keyOf(field)}: ${nullOr("Schema.Number", field.nullable)}`
		: `${field.name}: ${nullOr(MAPPINGS[field.type].model, field.nullable)}`;

const viewField = (field: Field) =>
	field.kind === "belongsTo"
		? `${keyOf(field)}: ${nullOr("Schema.Number", field.nullable)}`
		: `${field.name}: ${nullOr(MAPPINGS[field.type].view, field.nullable)}`;

const migrationColumn = (field: Field, related: ReadonlyMap<string, Related>, db: string) => {
	const nullable = field.nullable ? ".nullable()" : "";
	if (field.kind === "column")
		return `t.${MAPPINGS[field.type].column}("${column(field.name)}")${nullable};`;
	const target = related.get(field.Model)!;
	const key = column(keyOf(field));
	if (target.db === undefined || target.db === db)
		return `t.foreignId("${key}")${nullable}.constrained("${target.table}");`;
	// A foreign key can't point into another database.
	return `t.foreignId("${key}")${nullable}; // ${target.Model} is in the ${target.db} database`;
};

/** The Model a relation points at: its module, table and database, from its models.ts. */
const findRelated = (
	root: string,
	Model: string,
	self: { Name: string; table: string; db: string },
) =>
	Effect.gen(function* () {
		if (Model === self.Name)
			return { Model, module: undefined, table: self.table, db: self.db } satisfies Related;
		const module = yield* modelModule(root, Model);
		const source = yield* Effect.promise(() =>
			readFile(join(root, "modules", module, "models.ts"), "utf8"),
		);
		const declared = new RegExp(
			`export class ${Model} extends Model\\.Class[\\s\\S]*?\\{\\s*table:\\s*"(\\w+)"\\s*,\\s*db:\\s*(\\w+)`,
		).exec(source);
		const db =
			declared === null
				? undefined
				: new RegExp(`import ${declared[2]} from "#space/db/(\\w+)\\.ts"`).exec(source)?.[1];
		return {
			Model,
			module,
			table: declared?.[1] ?? tableName(Model),
			db,
		} satisfies Related;
	});

// What the scaffold writes

/** The names a Scaffold's files use, from its Model's name. */
export interface Names {
	/** `Post` */
	readonly Name: string;
	/** `post`, a value of it */
	readonly name: string;
	/** `posts`, its module */
	readonly module: string;
	/** `Posts`, the module's logic as a namespace, and the list Query's noun */
	readonly Plural: string;
	readonly table: string;
	readonly db: string;
}

export const namesOf = (Name: string, db: string): Names => {
	const module = moduleName(Name);
	return {
		Name,
		name: camel(Name),
		module,
		Plural: pascal(module),
		table: tableName(Name),
		db,
	};
};

const source = (
	imports: readonly Import[],
	body: readonly string[],
	header: readonly string[] = [],
) => {
	const spacefn = imports.filter((i) => !i.from.startsWith(".") && !i.from.startsWith("#"));
	const app = imports.filter((i) => i.from.startsWith("#"));
	const local = imports.filter((i) => i.from.startsWith("."));
	const blocks = [spacefn, app, local]
		.filter((group) => group.length > 0)
		.map((group) => addImports("", group).trimEnd());
	return [...header, blocks.join("\n\n"), "", ...body].join("\n");
};

export const modelsSource = (
	names: Names,
	fields: readonly Field[],
	related: ReadonlyMap<string, Related>,
) => {
	const Db = dbClassName(names.db);
	const imports: Import[] = [];
	if (fields.some((f) => f.kind === "belongsTo" || MAPPINGS[f.type].model.startsWith("Schema")))
		imports.push({ from: "effect", names: ["Schema"] });
	imports.push({ from: "spacefn", names: ["Model"] });
	imports.push({ from: `#space/db/${names.db}.ts`, default: Db });
	for (const target of related.values())
		if (target.module !== undefined && target.module !== names.module)
			imports.push({ from: `#modules/${target.module}/models.ts`, names: [target.Model] });
	const statics = fields.flatMap((field) =>
		field.kind === "belongsTo"
			? [
					`static ${field.name} = Model.belongsTo(() => ${field.Model}, { foreignKey: "${keyOf(field)}" });`,
				]
			: [],
	);
	return source(imports, [
		modelCode({
			Name: names.Name,
			db: names.db,
			table: names.table,
			fields: [
				"id: Model.Id",
				...fields.map(modelField),
				"createdAt: Model.CreatedAt",
				"updatedAt: Model.UpdatedAt",
			],
			statics,
		}),
	]);
};

export const migrationOf = (
	names: Names,
	fields: readonly Field[],
	related: ReadonlyMap<string, Related>,
) =>
	migrationSource(`create_${names.table}`, names.table, [
		...fields.map((field) => migrationColumn(field, related, names.db)),
		"t.timestamps();",
	]);

export const policiesSource = (names: Names) =>
	source(
		[
			{ from: "spacefn", names: ["Policy"] },
			{ from: "./models.ts", names: [names.Name] },
		],
		[
			policyCode(
				names.Name,
				["before", "view", "create", "update", "delete"],
				"true",
				"TODO: who may?",
			),
		],
	);

/** The Queries and Commands, each by its Action. */
const api = (names: Names) => ({
	list: `List${names.Plural}`,
	show: `Show${names.Name}`,
	create: `Create${names.Name}`,
	update: `Update${names.Name}`,
	delete: `Delete${names.Name}`,
});

export const apiSource = (names: Names, fields: readonly Field[]) => {
	const { Name } = names;
	const q = api(names);
	const load = `({ payload }) => ${Name}.find(payload.id)`;
	return source(
		[
			{ from: "effect", names: ["Schema"] },
			{ from: "spacefn/ui", names: ["Command", "NotFound", "Query"] },
			{ from: "./models.ts", names: [Name] },
			{ from: "./policies.ts", names: [`${Name}Policy`] },
		],
		[
			`/** What a ${Name}'s form sends. */`,
			`export const ${Name}Fields = {`,
			...fields.map((field) => `\t${viewField(field)},`),
			"};",
			"",
			`/** A ${Name} as the pages see it. */`,
			`export const ${Name}View = Schema.Struct({ id: Schema.Number, ...${Name}Fields });`,
			`export type ${Name}View = typeof ${Name}View.Type;`,
			"",
			`/** A page of ${names.module}, newest first. */`,
			`export const ${q.list} = Query.make("${q.list}", {`,
			"\tpayload: { page: Schema.Int },",
			"\tsuccess: Schema.Struct({",
			`\t\trows: Schema.Array(${Name}View),`,
			"\t\ttotal: Schema.Number,",
			"\t\tpage: Schema.Number,",
			"\t\tperPage: Schema.Number,",
			"\t\tpages: Schema.Number,",
			"\t}),",
			'\taccess: "authenticated",',
			'\tstaleTime: "1 minute",',
			"});",
			"",
			`export const ${q.show} = Query.make("${q.show}", {`,
			"\tpayload: { id: Schema.Number },",
			`\tsuccess: ${Name}View,`,
			"\terrors: [NotFound],",
			'\taccess: "authenticated",',
			'\tstaleTime: "1 minute",',
			"});",
			"",
			`export const ${q.create} = Command.make("${q.create}", {`,
			`\tpayload: ${Name}Fields,`,
			"\tsuccess: Schema.Struct({ id: Schema.Number }),",
			'\taccess: "authenticated",',
			`\tinvalidates: () => [${q.list}],`,
			"});",
			"",
			`export const ${q.update} = Command.make("${q.update}", {`,
			`\tpayload: { id: Schema.Number, ...${Name}Fields },`,
			"\terrors: [NotFound],",
			`\taccess: { authenticated: ${Name}Policy.can("update", ${load}) },`,
			`\tinvalidates: ({ id }) => [${q.list}, ${q.show}.entry({ id })],`,
			"});",
			"",
			`export const ${q.delete} = Command.make("${q.delete}", {`,
			"\tpayload: { id: Schema.Number },",
			"\terrors: [NotFound],",
			`\taccess: { authenticated: ${Name}Policy.can("delete", ${load}) },`,
			`\tinvalidates: ({ id }) => [${q.list}, ${q.show}.entry({ id })],`,
			"});",
			"",
		],
		[
			`// The ${names.module} Queries and Commands, as the pages see them. The browser imports this file`,
			"// too, so it only declares them: api.server.ts beside it implements them on the server.",
		],
	);
};

export const apiServerSource = (names: Names) => {
	const q = api(names);
	return source(
		[
			{ from: "spacefn", names: ["Api"] },
			{ from: `./${names.module}.ts`, default: `* as ${names.Plural}` },
		],
		[
			"export default Api.handle({",
			`\t${q.list}: ({ page }) => ${names.Plural}.list(page),`,
			`\t${q.show}: ({ id }) => ${names.Plural}.show(id),`,
			`\t${q.create}: (fields) => ${names.Plural}.create(fields),`,
			`\t${q.update}: ({ id, ...changes }) => ${names.Plural}.update(id, changes),`,
			`\t${q.delete}: ({ id }) => ${names.Plural}.remove(id),`,
			"});",
			"",
		],
		["// What the pages' Queries and Commands run on the server. The browser calls them over RPC."],
	);
};

export const logicSource = (names: Names) => {
	const { Name, name } = names;
	return source(
		[
			{ from: "effect", names: ["Effect"] },
			{ from: "./api.ts", names: [`${Name}Fields`] },
			{ from: "./models.ts", names: [Name] },
		],
		[
			`/** What a ${Name}'s form sends, decoded. */`,
			`type Fields = { readonly [K in keyof typeof ${Name}Fields]: (typeof ${Name}Fields)[K]["Type"] };`,
			"",
			"/** How many rows a page of the list has. */",
			"export const PER_PAGE = 20;",
			"",
			`/** A page of ${names.module}, newest first. */`,
			"export const list = (page: number) =>",
			`\t${Name}.query()`,
			`\t\t.orderBy(${Name}.columns.id.desc())`,
			"\t\t.paginate({ page: Math.max(1, page), perPage: PER_PAGE });",
			"",
			`export const show = (id: number) => ${Name}.findOrFail(id);`,
			"",
			"export const create = (fields: Fields) =>",
			`\t${Name}.create(fields).pipe(Effect.map(({ id }) => ({ id })));`,
			"",
			"export const update = (id: number, changes: Fields) =>",
			`\t${Name}.findOrFail(id).pipe(`,
			`\t\tEffect.flatMap((${name}) => ${name}.update(changes)),`,
			"\t\tEffect.asVoid,",
			"\t);",
			"",
			"export const remove = (id: number) =>",
			`\t${Name}.findOrFail(id).pipe(Effect.flatMap((${name}) => ${name}.delete()));`,
			"",
		],
	);
};

/** The test's values for each field, to create and then to update. */
const samples = (fields: readonly Field[]) =>
	fields.map((field) => {
		if (field.kind === "belongsTo")
			return { field, key: keyOf(field), values: ["1", "1"] as const, compare: true };
		const values = MAPPINGS[field.type].samples(words(field.name).join(" "));
		return { field, key: field.name, values, compare: field.type !== "datetime" };
	});

export const testSource = (names: Names, fields: readonly Field[], App: string) => {
	const { Name, name } = names;
	const q = api(names);
	const values = samples(fields);
	const object = (index: 0 | 1, all: boolean) =>
		values
			.filter((value) => all || value.compare)
			.map((value) => `${value.key}: ${value.values[index]}`)
			.join(", ");
	const relations = fields.filter((field) => field.kind === "belongsTo");
	return source(
		[
			{ from: "@effect/vitest", names: ["describe", "expect", "it"] },
			{
				from: "effect",
				names: [
					"Cause",
					...(fields.some((f) => f.kind === "column" && f.type === "datetime") ? ["DateTime"] : []),
					"Effect",
					"Exit",
				],
			},
			{ from: "spacefn/testing", names: ["testApp"] },
			{ from: "#infra/app.ts", names: [App] },
			{ from: "./api.ts", names: Object.values(q).sort() },
		],
		[
			"// TODO: the env the App needs to start, such as AUTH_SECRET and APP_URL.",
			"const env = {};",
			"",
			`// TODO: a user, as the App's Auth reads them. ${Name}Policy decides what they may do.`,
			"const user = { id: 1 };",
			"",
			...(relations.length > 0
				? [
						`// TODO: ${relations.map((r) => `${keyOf(r)} is a ${r.Model}`).join(", ")} the test creates first.`,
					]
				: []),
			`const ${name} = { ${object(0, true)} };`,
			`const changed = { ${object(1, true)} };`,
			"",
			"/** What a call failed with: a declared error's `_tag`, or the name of a refused `access`, which RPC sends as a defect. */",
			"const failure = (exit: Exit.Exit<unknown, unknown>) => {",
			"\tif (Exit.isSuccess(exit)) return undefined;",
			"\tconst error = Cause.squash(exit.cause) as { readonly _tag?: string; readonly name?: string };",
			"\treturn error._tag ?? error.name;",
			"};",
			"",
			"const value = <A, E>(exit: Exit.Exit<A, E>): A => {",
			"\tif (Exit.isFailure(exit)) throw new Error(Cause.pretty(exit.cause));",
			"\treturn exit.value;",
			"};",
			"",
			`describe("${names.module}", () => {`,
			`\tit.effect("creates, shows, lists, updates and deletes a ${Name}", () =>`,
			"\t\tEffect.gen(function* () {",
			`\t\t\tconst app = (yield* testApp(${App}, { env })).actingAs(user);`,
			`\t\t\tconst { id } = value(yield* app.rpc(${q.create}, ${name}));`,
			`\t\t\texpect(value(yield* app.rpc(${q.show}, { id }))).toMatchObject({ id, ${object(0, false)} });`,
			`\t\t\texpect(value(yield* app.rpc(${q.list}, { page: 1 }))).toMatchObject({`,
			"\t\t\t\ttotal: 1,",
			"\t\t\t\trows: [{ id }],",
			"\t\t\t});",
			"",
			`\t\t\tvalue(yield* app.rpc(${q.update}, { id, ...changed }));`,
			`\t\t\texpect(value(yield* app.rpc(${q.show}, { id }))).toMatchObject({ id, ${object(1, false)} });`,
			"",
			`\t\t\tvalue(yield* app.rpc(${q.delete}, { id }));`,
			`\t\t\texpect(failure(yield* app.rpc(${q.show}, { id }))).toBe("NotFound");`,
			"\t\t}),",
			"\t);",
			"",
			'\tit.effect("refuses each call to a guest", () =>',
			"\t\tEffect.gen(function* () {",
			`\t\t\tconst guest = yield* testApp(${App}, { env });`,
			`\t\t\texpect(failure(yield* guest.rpc(${q.list}, { page: 1 }))).toBe("Unauthorized");`,
			`\t\t\texpect(failure(yield* guest.rpc(${q.show}, { id: 1 }))).toBe("Unauthorized");`,
			`\t\t\texpect(failure(yield* guest.rpc(${q.create}, ${name}))).toBe("Unauthorized");`,
			`\t\t\texpect(failure(yield* guest.rpc(${q.update}, { id: 1, ...changed }))).toBe("Unauthorized");`,
			`\t\t\texpect(failure(yield* guest.rpc(${q.delete}, { id: 1 }))).toBe("Unauthorized");`,
			"\t\t}),",
			"\t);",
			"});",
			"",
		],
	);
};

// Writing

/** A file the scaffold writes, from the app root. */
export interface Planned {
	readonly file: string;
	readonly content: string;
}

/** The migration's file: the one that creates the table already, with --force, else a new one. */
const migrationFile = (root: string, names: Names) =>
	Effect.gen(function* () {
		const dir = `database/${names.db}/migrations`;
		const existing = existsSync(join(root, dir))
			? (yield* Effect.promise(() => readdir(join(root, dir)))).find((file) =>
					new RegExp(`^\\d{4}_\\d\\d_\\d\\d_\\d{6}_create_${names.table}(?:_table)?\\.ts$`).test(
						file,
					),
				)
			: undefined;
		if (existing !== undefined) return `${dir}/${existing}`;
		return `${dir}/${yield* nextStamp(join(root, dir), new Date())}_create_${names.table}.ts`;
	});

/** Writes every file, or none: without `force`, each one there already is listed in the error. */
export const writeAll = (root: string, files: readonly Planned[], force: boolean) =>
	Effect.gen(function* () {
		const there = files.filter(({ file }) => existsSync(join(root, file))).map(({ file }) => file);
		if (there.length > 0 && !force)
			return yield* makeError(
				`The Scaffold would overwrite ${there.length === 1 ? "a file" : `${there.length} files`}: ${there.join(", ")}`,
				"Pick another Model, remove them, or pass --force to overwrite them.",
			);
		const written: Written[] = [];
		for (const { file, content } of files) {
			const path = join(root, file);
			const action = existsSync(path) ? "updated" : "created";
			yield* Effect.promise(async () => {
				await mkdir(dirname(path), { recursive: true });
				await writeFile(path, content);
			});
			written.push({ file, action });
		}
		return written;
	});

export default generator({
	name: "scaffold",
	description:
		"The Scaffold for a new Model: its module, migration, Policy, Pages (or Endpoints with --api) and test",
	config: {
		name: Argument.String("model").pipe(Argument.withDescription("e.g. Post")),
		fields: Argument.String("fields").pipe(
			Argument.withDescription(
				`name:type, name:type? when nullable, or name:belongsTo:Model. Types: ${FIELD_TYPES.join(", ")}`,
			),
			Argument.atLeast(1),
		),
		db: dbOption,
		app: Flag.String("app").pipe(
			Flag.withDescription("Its App, when there are several: app/<app>/routes/"),
			Flag.optional,
		),
		force: Flag.Boolean("force").pipe(
			Flag.withDescription("Overwrite the files that are there already"),
			Flag.withDefault(false),
		),
	},
	run: (root, input) =>
		Effect.gen(function* () {
			const Name = yield* className(input.name, "Model");
			const fields = yield* parseFields(input.fields);
			const db = yield* pickDb(root, Option.getOrUndefined(input.db));
			const names = namesOf(Name, db);
			const related = new Map<string, Related>();
			for (const field of fields)
				if (field.kind === "belongsTo" && !related.has(field.Model))
					related.set(field.Model, yield* findRelated(root, field.Model, names));
			const folder = yield* Effect.tryPromise({
				try: () => pickFolder(root, Option.getOrUndefined(input.app), "the Scaffold's Pages"),
				catch: (error) =>
					makeError((error as Error).message, "Pass --app with the folder of its App in app/."),
			});
			const App = yield* Effect.promise(() => testedApp(root, folder));
			const dir = `modules/${names.module}`;
			const files: Planned[] = [
				{ file: `${dir}/models.ts`, content: modelsSource(names, fields, related) },
				{ file: yield* migrationFile(root, names), content: migrationOf(names, fields, related) },
				{ file: `${dir}/policies.ts`, content: policiesSource(names) },
				{ file: `${dir}/api.ts`, content: apiSource(names, fields) },
				{ file: `${dir}/api.server.ts`, content: apiServerSource(names) },
				{ file: `${dir}/${names.module}.ts`, content: logicSource(names) },
				{ file: `${dir}/${names.module}.test.ts`, content: testSource(names, fields, App) },
			];
			return yield* writeAll(root, files, input.force);
		}),
});
