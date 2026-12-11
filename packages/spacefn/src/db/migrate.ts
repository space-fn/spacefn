import { Effect, Schema } from "effect";
import type { SqlError } from "effect/sql";

import { splitStatements } from "../sql/index.ts";
import { unsafe, type DbConnection, type SqlStatement } from "./connection.ts";

/**
 * A migration as it runs: its file name and the SQL its schema-builder steps
 * compile to on the database's dialect. `space gen` writes them into
 * `.space/db/<name>.ts`.
 */
export interface MigrationScript {
	/** File name without extension, e.g. `2026_12_04_120000_create_shops`. */
	readonly id: string;
	readonly sql: string;
	/**
	 * The SQL to run instead on Postgres, for a migration spacefn ships that
	 * runs on either dialect. Its checksum is the one the ledger keeps there.
	 */
	readonly postgres?: string | undefined;
	/**
	 * `false` runs the statements one by one, outside a transaction, for what a
	 * database refuses inside one (Postgres' `CREATE INDEX CONCURRENTLY`). One
	 * that fails halfway leaves the statements before it applied.
	 */
	readonly transaction?: false | undefined;
}

/** The migration's SQL on `db`'s dialect. */
const sqlOn = (db: Pick<DbConnection, "dialect">, migration: MigrationScript) =>
	db.dialect === "postgres" && migration.postgres !== undefined
		? migration.postgres
		: migration.sql;

/** The table that records applied migrations. */
export const LEDGER = "space_migrations";

export class MigrationError extends Schema.TaggedError<MigrationError>()("MigrationError", {
	reason: Schema.Literals(["changed", "invalid-id"]),
	id: Schema.optional(Schema.String),
	message: Schema.String,
}) {}

/** Hex SHA-256 of a migration's SQL. */
export const checksum = (sql: string): Effect.Effect<string> =>
	Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(sql))).pipe(
		Effect.map((digest) =>
			Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(""),
		),
	);

// Ids become ledger keys and file names, so they stay boring.
const checkId = (id: string) =>
	/^[A-Za-z0-9_.-]+$/.test(id)
		? Effect.void
		: Effect.fail(
				new MigrationError({
					reason: "invalid-id",
					id,
					message: `Migration name "${id}" may only use letters, digits, _, - and .`,
				}),
			);

const statements = (script: string): SqlStatement[] =>
	splitStatements(script).map((sql) => ({ sql }));

const ensureLedger = (db: DbConnection) =>
	db.atomic([
		{
			sql: `CREATE TABLE IF NOT EXISTS ${LEDGER} (id TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL)`,
		},
	]);

const readLedger = (db: DbConnection) =>
	db.sql
		.unsafe<{ id: string; checksum: string }>(`SELECT id, checksum FROM ${LEDGER} ORDER BY id`)
		.pipe(Effect.map((rows) => new Map(rows.map((row) => [row.id, row.checksum]))));

/**
 * The applied migrations by id. A start whose ledger is there costs this one
 * read; the first one creates the ledger, and tries once more when another
 * instance creating it at the same moment made that fail.
 */
const ledger = (db: DbConnection) =>
	readLedger(db).pipe(
		Effect.catchTag("SqlError", () =>
			ensureLedger(db).pipe(Effect.retry({ times: 1 }), Effect.andThen(readLedger(db))),
		),
	);

export type MigrationState = "applied" | "pending" | "changed";

export interface MigrationStatus {
	readonly migrations: readonly { readonly id: string; readonly state: MigrationState }[];
	/** Ledger rows with no migration file: applied elsewhere, or the file was deleted. */
	readonly unknown: readonly string[];
}

/** Compares the migration files with the ledger. Creates the ledger when it is missing. */
export const migrationStatus = Effect.fnUntraced(function* (
	db: DbConnection,
	migrations: readonly MigrationScript[],
): Effect.fn.Return<MigrationStatus, SqlError.SqlError> {
	const applied = yield* ledger(db);
	const known = new Set(migrations.map((m) => m.id));
	const states = yield* Effect.forEach(migrations, (m) =>
		Effect.map(checksum(sqlOn(db, m)), (sum) => {
			const recorded = applied.get(m.id);
			const state: MigrationState =
				recorded === undefined ? "pending" : recorded === sum ? "applied" : "changed";
			return { id: m.id, state };
		}),
	);
	return { migrations: states, unknown: [...applied.keys()].filter((id) => !known.has(id)) };
});

const apply = Effect.fnUntraced(function* (
	db: DbConnection,
	migrations: readonly MigrationScript[],
): Effect.fn.Return<string[], SqlError.SqlError | MigrationError> {
	const applied = yield* ledger(db);
	const ran: string[] = [];
	for (const migration of migrations) {
		yield* checkId(migration.id);
		const sql = sqlOn(db, migration);
		const sum = yield* checksum(sql);
		const recorded = applied.get(migration.id);
		if (recorded !== undefined) {
			if (recorded !== sum)
				return yield* new MigrationError({
					reason: "changed",
					id: migration.id,
					message: `Migration ${migration.id} changed after it was applied. Add a new migration instead of editing it.`,
				});
			continue;
		}
		const record: SqlStatement = {
			sql: `INSERT INTO ${LEDGER} (id, checksum, applied_at) VALUES (?, ?, ?)`,
			params: [migration.id, sum, new Date().toISOString()],
		};
		const run =
			migration.transaction === false
				? Effect.forEach(statements(sql), (statement) => unsafe(db, statement), {
						discard: true,
					}).pipe(Effect.andThen(db.atomic([record])))
				: db.atomic([...statements(sql), record]);
		const mine = yield* run.pipe(
			Effect.as(true),
			// Another instance may have applied it meanwhile: then its ledger row is there, and this one goes on.
			Effect.catchTag("SqlError", (error) =>
				Effect.flatMap(readLedger(db), (now) =>
					now.get(migration.id) === sum ? Effect.succeed(false) : Effect.fail(error),
				),
			),
		);
		if (mine) ran.push(migration.id);
	}
	return ran;
});

/**
 * Applies pending migrations in order, each atomically with its ledger row
 * (unless it asks for no transaction), and returns the ids it applied. A migration edited after it was applied is
 * refused. Instances starting together can race to the same migration: the
 * ledger row lets one win, and the others see it and go on to the next, however
 * many are pending. A migration that fails is not tried again: its error is
 * the one the caller gets.
 */
export const applyMigrations = (
	db: DbConnection,
	migrations: readonly MigrationScript[],
): Effect.Effect<string[], SqlError.SqlError | MigrationError> =>
	apply(db, migrations).pipe(
		Effect.withSpan("db.migrate", { attributes: { "db.migrations.total": migrations.length } }),
	);
