// space make:migration <name>: a timestamped file in database/<db>/migrations/.
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";

import { Effect, Option } from "effect";
import { Argument, Flag } from "effect/cli";

import { createFile, generator, makeError, pickDb, snake } from "./generator.ts";

/** `2026_12_04_170512`, in UTC: the migrations run in the order of their names. */
export const timestamp = (date: Date) => {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${date.getUTCFullYear()}_${pad(date.getUTCMonth() + 1)}_${pad(date.getUTCDate())}_${pad(
		date.getUTCHours(),
	)}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
};

/** A migration's source: `create_<table>` creates the table, any other name changes one. */
export const migrationSource = (name: string, table?: string, columns: readonly string[] = []) => {
	const created = /^create_(\w+?)(?:_table)?$/.exec(name);
	const target = table ?? created?.[1] ?? /_(?:to|from|in|on)_(\w+?)(?:_table)?$/.exec(name)?.[1];
	return [
		'import { Migration } from "spacefn";',
		"",
		"export default Migration.make((schema) =>",
		created
			? `\tschema.create("${target}", (t) => {\n${["t.id();", ...columns].map((line) => `\t\t${line}\n`).join("")}\t}),`
			: `\tschema.table("${target ?? "table_name"}", (t) => {\n\t\t// t.string("column");\n\t}),`,
		");",
		"",
	].join("\n");
};

/**
 * A stamp later than every migration in `dir`: two made in the same second
 * would otherwise run in the order of their names.
 */
export const nextStamp = (dir: string, now: Date) =>
	Effect.promise(async () => {
		const files = existsSync(dir) ? await readdir(dir) : [];
		const latest = files
			.map((file) => /^(\d{4})_(\d\d)_(\d\d)_(\d\d)(\d\d)(\d\d)_/.exec(file))
			.filter((match) => match !== null)
			.map(([, y, mo, d, h, mi, s]) => Date.UTC(+y!, +mo! - 1, +d!, +h!, +mi!, +s!))
			.reduce((a, b) => Math.max(a, b), 0);
		return timestamp(new Date(Math.max(now.getTime(), latest + 1000)));
	});

export const writeMigration = (
	root: string,
	db: string,
	name: string,
	table?: string,
	columns?: readonly string[],
) =>
	Effect.gen(function* () {
		const dir = `database/${db}/migrations`;
		const stamp = yield* nextStamp(join(root, dir), new Date());
		return yield* createFile(
			root,
			`${dir}/${stamp}_${name}.ts`,
			migrationSource(name, table, columns),
		);
	});

export const dbOption = Flag.String("db").pipe(
	Flag.withDescription("Its database: a folder in database/. Default: the only one"),
	Flag.optional,
);

export default generator({
	name: "migration",
	description: "A migration in database/<db>/migrations/: create_<table> creates one",
	config: {
		name: Argument.String("name").pipe(Argument.withDescription("e.g. create_orders")),
		db: dbOption,
	},
	run: (root, { name, db }) =>
		Effect.gen(function* () {
			const file = snake(name);
			if (file === "")
				return yield* makeError(
					`${JSON.stringify(name)} can't name a migration`,
					"e.g. create_orders",
				);
			return [yield* writeMigration(root, yield* pickDb(root, Option.getOrUndefined(db)), file)];
		}),
});
