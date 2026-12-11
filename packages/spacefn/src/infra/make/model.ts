// space make:model <Name>: a Model in modules/<module>/models.ts, with its migration and factory.
import { Effect, Option } from "effect";
import { Argument, Flag } from "effect/cli";

import {
	appendToFile,
	className,
	generator,
	moduleName,
	dbExport,
	pickDb,
	tableName,
	type Written,
} from "./generator.ts";
import { dbOption, writeMigration } from "./migration.ts";

/** A Model's class: its fields, one per line when they don't fit on one, and its relations. */
export const modelCode = (model: {
	readonly Name: string;
	readonly db: string;
	/** The database's export in `config/db.ts`, e.g. `Main`. */
	readonly Db: string;
	readonly table: string;
	readonly fields: readonly string[];
	readonly statics?: readonly string[];
	readonly soft?: boolean;
}) => {
	const { Name, db, Db, table, fields, statics = [], soft = false } = model;
	const inline = `\t{ ${fields.join(", ")} },`;
	return [
		`/** A ${Name}, in the ${db} database's \`${table}\` table. */`,
		`export class ${Name} extends Model.Class<${Name}>("${Name}")(`,
		...(inline.length <= 90
			? [inline]
			: ["\t{", ...fields.map((field) => `\t\t${field},`), "\t},"]),
		`\t{ table: "${table}", db: ${Db}${soft ? ", softDeletes: true" : ""} },`,
		statics.length === 0 ? ") {}" : [") {", ...statics.map((line) => `\t${line}`), "}"].join("\n"),
		"",
	].join("\n");
};

export default generator({
	name: "model",
	description: "A Model in modules/<module>/models.ts, by default the module of its plural",
	config: {
		name: Argument.String("name").pipe(Argument.withDescription("e.g. Shop")),
		module: Flag.String("module").pipe(
			Flag.withDescription("Its module: a folder in modules/. Default: its name's plural"),
			Flag.optional,
		),
		db: dbOption,
		migration: Flag.Boolean("migration").pipe(
			Flag.withAlias("m"),
			Flag.withDescription("Also make the migration that creates its table"),
			Flag.withDefault(false),
		),
		factory: Flag.Boolean("factory").pipe(
			Flag.withAlias("f"),
			Flag.withDescription("Also make its factory, for tests and seeds"),
			Flag.withDefault(false),
		),
		softDeletes: Flag.Boolean("soft-deletes").pipe(
			Flag.withDescription("delete() sets deletedAt, and queries leave Trashed rows out"),
			Flag.withDefault(false),
		),
	},
	run: (root, input) =>
		Effect.gen(function* () {
			const Name = yield* className(input.name, "Model");
			const db = yield* pickDb(root, Option.getOrUndefined(input.db));
			const module = Option.getOrElse(input.module, () => moduleName(Name));
			const table = tableName(Name);
			const Db = dbExport(root, db);
			const soft = input.softDeletes;
			const written: Written[] = [
				yield* appendToFile(root, `modules/${module}/models.ts`, {
					name: Name,
					imports: [
						{ from: "effect", names: ["Schema"] },
						{ from: "spacefn", names: ["Model"] },
						{ from: Db.from, names: [Db.name] },
					],
					code: modelCode({
						Name,
						db,
						Db: Db.name,
						table,
						fields: soft
							? ["id: Model.Id", "name: Schema.String", "deletedAt: Model.DeletedAt"]
							: ["id: Model.Id", "name: Schema.String"],
						soft,
					}),
				}),
			];
			if (input.factory)
				written.push(
					yield* appendToFile(root, `modules/${module}/models.ts`, {
						name: `${Name}Factory`,
						imports: [],
						code: [
							`export const ${Name}Factory = Model.factory(${Name}, {`,
							`\tdefinition: (n) => ({ name: \`${Name} \${n}\` }),`,
							"});",
							"",
						].join("\n"),
					}),
				);
			if (input.migration)
				written.push(
					yield* writeMigration(root, db, `create_${table}`, table, [
						't.string("name");',
						...(soft ? ['t.dateTime("deleted_at").nullable();'] : []),
					]),
				);
			// The factory adds to the file the Model was written to: report it once.
			return written.filter(
				(entry, index) => written.findIndex((other) => other.file === entry.file) === index,
			);
		}),
});
