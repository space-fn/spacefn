import { unsafe, type DbConnection, type SqlStatement } from "../db/connection.ts";
// Observe's own Database: Exception groups and hourly rollups everywhere, and in
// `space dev` the raw spans, logs and metrics too (the SQLite Telemetry store).
import { connectionOf, database, type QueryTypes } from "../db/database.ts";

/** Observe's migrations, in order, each with its Postgres form beside it. */
const sqliteMigrations = [
	{
		id: "0001_observe",
		sql: `CREATE TABLE spans (
	trace_id TEXT NOT NULL,
	span_id TEXT NOT NULL,
	parent_id TEXT,
	app TEXT NOT NULL,
	platform TEXT NOT NULL,
	name TEXT NOT NULL,
	kind INTEGER NOT NULL,
	start REAL NOT NULL,
	duration REAL NOT NULL,
	error INTEGER NOT NULL,
	error_type TEXT,
	error_message TEXT,
	stack TEXT,
	attributes TEXT NOT NULL
);
CREATE INDEX spans_start ON spans (start);
CREATE INDEX spans_trace ON spans (trace_id);
CREATE INDEX spans_name ON spans (name, start);
CREATE TABLE logs (
	time REAL NOT NULL,
	app TEXT NOT NULL,
	platform TEXT NOT NULL,
	level TEXT NOT NULL,
	message TEXT NOT NULL,
	trace_id TEXT,
	span_id TEXT,
	attributes TEXT NOT NULL
);
CREATE INDEX logs_time ON logs (time);
CREATE INDEX logs_trace ON logs (trace_id);
CREATE TABLE metrics (
	time REAL NOT NULL,
	app TEXT NOT NULL,
	platform TEXT NOT NULL,
	name TEXT NOT NULL,
	kind TEXT NOT NULL,
	value REAL NOT NULL,
	count REAL NOT NULL,
	attributes TEXT NOT NULL
);
CREATE INDEX metrics_time ON metrics (name, time);
CREATE TABLE exception_groups (
	fingerprint TEXT PRIMARY KEY,
	app TEXT NOT NULL,
	type TEXT NOT NULL,
	message TEXT NOT NULL,
	frame TEXT,
	stack TEXT,
	count INTEGER NOT NULL,
	first_seen REAL NOT NULL,
	last_seen REAL NOT NULL,
	last_trace_id TEXT,
	status TEXT NOT NULL DEFAULT 'open'
);
CREATE INDEX exception_groups_seen ON exception_groups (last_seen);
CREATE TABLE rollups (
	hour INTEGER NOT NULL,
	app TEXT NOT NULL,
	name TEXT NOT NULL,
	count INTEGER NOT NULL,
	errors INTEGER NOT NULL,
	total REAL NOT NULL,
	buckets TEXT NOT NULL,
	PRIMARY KEY (hour, app, name)
);`,
	},
	{
		id: "0002_exception_page",
		sql: `ALTER TABLE exception_groups ADD COLUMN last_url TEXT;`,
	},
	{
		id: "0003_batch_keys",
		sql: `CREATE TABLE written_batches (key TEXT PRIMARY KEY, time REAL NOT NULL);
CREATE TABLE counted_batches (key TEXT PRIMARY KEY, time REAL NOT NULL);`,
	},
	{
		id: "0004_exception_traces",
		sql: `CREATE TABLE exception_traces (
	fingerprint TEXT NOT NULL,
	trace_id TEXT NOT NULL,
	time REAL NOT NULL,
	PRIMARY KEY (fingerprint, trace_id)
);
CREATE INDEX exception_traces_time ON exception_traces (time);`,
	},
] as const;

/**
 * SQLite's types as Postgres has them: `REAL` is a 4-byte float there, too
 * small for a time in milliseconds, and an hour in milliseconds outgrows `INTEGER`.
 */
const onPostgres = (sql: string) =>
	sql.replaceAll(" REAL", " DOUBLE PRECISION").replace("hour INTEGER", "hour BIGINT");

export const migrations = sqliteMigrations.map((m) => ({ ...m, postgres: onPostgres(m.sql) }));

/** Observe's Database, `observe`: binding `DB_OBSERVE`, D1 on Cloudflare, Postgres (PGlite locally) on Bun. */
export class ObserveDb extends database<ObserveDb, Record<never, QueryTypes>>()({
	name: "observe",
	migrations,
	queries: {},
}) {
	declare readonly "~spacefn/resource": "database:observe";
}

/** The connection under Observe's Database, for the SQL Observe writes by hand. */
export const observeConnection = (db: object): DbConnection => connectionOf(db);

export const query = <A extends object>(
	connection: DbConnection,
	sql: string,
	params: unknown[] = [],
) => unsafe<A>(connection, { sql, params });

/** D1 binds at most 100 parameters to a statement, so inserts go in chunks. */
export const inserts = (
	table: string,
	columns: readonly string[],
	rows: readonly (readonly unknown[])[],
	suffix = "",
): SqlStatement[] => {
	const per = Math.max(1, Math.floor(100 / columns.length));
	const statements: SqlStatement[] = [];
	const tuple = `(${columns.map(() => "?").join(", ")})`;
	for (let i = 0; i < rows.length; i += per) {
		const chunk = rows.slice(i, i + per);
		statements.push({
			sql: `INSERT INTO ${table} (${columns.join(", ")}) VALUES ${chunk.map(() => tuple).join(", ")}${suffix}`,
			params: chunk.flat(),
		});
	}
	return statements;
};
