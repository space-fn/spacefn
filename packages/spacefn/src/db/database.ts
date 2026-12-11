import type { PgClient } from "@effect/sql-pg/PgClient";
import { Context, Effect, Layer, Option, Schema, SchemaTransformation, type Scope } from "effect";
import { SqlError, type SqlClient } from "effect/sql";

import { SpaceError } from "../http/errors.ts";
import type { ResourceId } from "../resource.ts";
import type { QueryMode } from "../sql/index.ts";
import { deferring } from "./after-commit.ts";
import { isStatement, makeStatement, type Statement, type StatementResult } from "./atomic.ts";
import { guarded, sameReason, unsafe, type DbConnection, type DbDialect } from "./connection.ts";
import { applyMigrations, type MigrationError, type MigrationScript } from "./migrate.ts";
import type { DbDriver } from "./resource.ts";

/** One query as `space gen` writes it into `.space/db/<name>.ts`. */
export interface QueryDefinition {
	readonly mode: QueryMode;
	/** Column → type in `@param` syntax: `"number"`, `"string?"` (nullable). */
	readonly columns: Readonly<Record<string, string>>;
	/** SQL pieces in order. A part with a `gate` is used only when every gate parameter is given. */
	readonly parts: readonly {
		readonly sql: string;
		readonly params: readonly string[];
		readonly gate: readonly string[] | null;
	}[];
}

/** When a database applies its migrations, from `migrateOn` in its `Database.make` in `infra/`. */
export type MigrateOn = "startup" | "call";

/**
 * Who opens a database, from `open` in its `Database.make` in `infra/`. `startup`:
 * `App.entry`, once. `manual`: the app, with `Main.layer(connection)`,
 * as for a database per tenant.
 */
export type DbOpen = "startup" | "manual";

export interface DbDefinition {
	readonly name: string;
	readonly migrations: readonly MigrationScript[];
	readonly queries: Readonly<Record<string, QueryDefinition>>;
	/** `startup`: as its layer builds. `call`: only through `migrate()`. Default `startup`. */
	readonly migrateOn?: MigrateOn;
}

/** The generated types of one query. */
export interface QueryTypes {
	readonly params: object;
	readonly row: object;
	readonly mode: QueryMode;
}

type QueryResult<T extends QueryTypes> = T["mode"] extends "many"
	? ReadonlyArray<T["row"]>
	: T["mode"] extends "one"
		? Option.Option<T["row"]>
		: void;

/** A query takes no argument when every parameter is optional. */
export type QueryFn<T extends QueryTypes> = {} extends T["params"]
	? (params?: T["params"]) => Effect.Effect<QueryResult<T>, SqlError.SqlError>
	: (params: T["params"]) => Effect.Effect<QueryResult<T>, SqlError.SqlError>;

/** The first part of each dotted name: a folder in `queries/`. */
type Namespaces<Q> = keyof Q extends infer K
	? K extends `${infer Head}.${string}`
		? Head
		: never
	: never;

/** The queries inside folder `N`, named without it. */
type Inside<Q, N extends string> = {
	[K in keyof Q as K extends `${N}.${infer Rest}` ? Rest : never]: Q[K];
};

/**
 * A database's typed queries, one function per query file. A folder in
 * `queries/` is a namespace: `todos/mark-done.sql` is `db.todos.markDone`.
 */
export type Database<Q extends Record<keyof Q, QueryTypes>> = {
	readonly [K in keyof Q as K extends `${string}.${string}` ? never : K]: QueryFn<Q[K]>;
} & {
	readonly [N in Namespaces<Q>]: Database<Inside<Q, N> & Record<keyof Inside<Q, N>, QueryTypes>>;
};

/** What a query file's statement gives in `atomic`: its rows, or the count of rows it changed. */
type StatementOf<X> = [X] extends [void] ? number : X;

/**
 * The queries as statics of the database class, each needing the database:
 * `yield* Main.listTodos()`, `yield* Main.todos.markDone({ id })`. Each
 * also builds its statement for `atomic`: `Main.todos.markDone.statement({ id })`.
 */
export type DatabaseAccessors<D, Self> = {
	readonly [K in keyof D]: D[K] extends (
		...args: infer A
	) => Effect.Effect<infer X, infer E, infer R>
		? ((...args: A) => Effect.Effect<X, E, R | Self>) & {
				readonly statement: (...args: A) => Statement<StatementOf<X>, Self>;
			}
		: DatabaseAccessors<D[K], Self>;
};

/**
 * Names a query can't have: the database class's own statics and the
 * service's. Codegen refuses a query file with one of them.
 */
export const RESERVED_QUERY_NAMES: readonly string[] = [
	"definition",
	"layer",
	"migrate",
	"transaction",
	"atomic",
	"native",
	"nativePg",
	"key",
	"of",
	"context",
	"use",
	"useSync",
	"pipe",
	"toJSON",
	"toString",
	"stack",
	"name",
	"length",
	"prototype",
	"constructor",
];

// SQLite has no boolean or blob types it returns consistently: booleans are
// 0/1, and drivers return blobs as Uint8Array, ArrayBuffer (libSQL) or an
// array of numbers (D1).
const SqliteBoolean = Schema.Union([Schema.Number, Schema.Boolean]).pipe(
	Schema.decodeTo(
		Schema.Boolean,
		SchemaTransformation.transform({
			decode: (value) => value !== 0 && value !== false,
			encode: (value) => (value ? 1 : 0),
		}),
	),
);
/** A `bytes` column: a `Uint8Array` whichever shape the driver gave the blob in. */
export const Bytes = Schema.Union([
	Schema.Uint8Array,
	Schema.instanceOf(ArrayBuffer),
	Schema.Array(Schema.Number),
]).pipe(
	Schema.decodeTo(
		Schema.Uint8Array,
		SchemaTransformation.transform({
			decode: (value) => (value instanceof Uint8Array ? value : new Uint8Array(value)),
			encode: (value) => value,
		}),
	),
);
const COLUMN: Record<string, Schema.Codec<unknown, unknown>> = {
	string: Schema.String,
	number: Schema.Number,
	boolean: SqliteBoolean as Schema.Codec<unknown, unknown>,
	bytes: Bytes as Schema.Codec<unknown, unknown>,
	unknown: Schema.Unknown,
};

const rowSchema = (columns: Readonly<Record<string, string>>) =>
	Schema.Struct(
		Object.fromEntries(
			Object.entries(columns).map(([name, declared]) => {
				const nullable = declared.endsWith("?");
				const base = COLUMN[nullable ? declared.slice(0, -1) : declared] ?? Schema.Unknown;
				return [name, nullable ? Schema.NullOr(base) : base];
			}),
		),
	);

// SQLite stores booleans as 0/1; Postgres takes them as they are.
const encodeParam = (dialect: DbDialect, value: unknown) =>
	value === undefined
		? null
		: dialect === "sqlite" && typeof value === "boolean"
			? Number(value)
			: value;

/** The SQL and values for one call, leaving out parts whose gate parameters are missing. */
export const buildQuery = (
	query: QueryDefinition,
	params: Readonly<Record<string, unknown>>,
	dialect: DbDialect = "sqlite",
): { readonly sql: string; readonly values: unknown[] } => {
	const sql: string[] = [];
	const values: unknown[] = [];
	for (const part of query.parts) {
		if (part.gate && !part.gate.every((name) => params[name] !== undefined)) continue;
		sql.push(part.sql);
		for (const name of part.params) values.push(encodeParam(dialect, params[name]));
	}
	return { sql: sql.join("\n"), values };
};

/** Decodes a query's rows into what its function gives: the rows, or the first as an `Option`. */
const readRows = (db: string, name: string, query: QueryDefinition) => {
	const decode = Schema.decodeUnknownEffect(Schema.Array(rowSchema(query.columns)));
	return (rows: readonly object[]) =>
		decode(rows).pipe(
			Effect.mapError(
				(cause) =>
					new Error(
						`Query ${db}.${name} returned rows that don't match its generated types. Run \`space gen\`, or check the migrations ran.`,
						{ cause },
					),
			),
			Effect.orDie,
			Effect.map((rows) => (query.mode === "one" ? Option.fromNullishOr(rows[0]) : rows)),
		);
};

const makeQuery = (connection: DbConnection, db: string, name: string, query: QueryDefinition) => {
	const read = readRows(db, name, query);
	return (params: Readonly<Record<string, unknown>> = {}) => {
		const { sql, values } = buildQuery(query, params, connection.dialect);
		const statement = guarded(connection, unsafe<object>(connection, { sql, params: values }));
		if (query.mode === "exec") return Effect.asVoid(statement);
		return Effect.flatMap(statement, read);
	};
};

/** Query `name` as a statement for `atomic`: an `exec` query gives the count of rows it changed. */
const queryStatement = (key: string, definition: DbDefinition, name: string) => {
	const query = definition.queries[name]!;
	const read = readRows(definition.name, name, query);
	return (params: Readonly<Record<string, unknown>> = {}) =>
		makeStatement<unknown, unknown>(key, (connection) => {
			const { sql, values } = buildQuery(query, params, connection.dialect);
			return Effect.succeed({
				statement: { sql, params: values, count: query.mode === "exec" },
				read: (result) => (typeof result === "number" ? Effect.succeed(result) : read(result)),
			});
		});
};

/** `PgClient`'s `TypeId`, written out so this module doesn't load `@effect/sql-pg`. */
const PG_CLIENT = "~@effect/sql-pg/PgClient";

/** The connection each built database runs on, for `migrate()`, without widening its type. */
const connections = new WeakMap<object, DbConnection>();

/** The connection under a built database service, for the Models that live in it. */
export const connectionOf = (db: object): DbConnection => {
	const connection = connections.get(db);
	if (!connection) throw new Error("Not a database built by its layer");
	return connection;
};

/** Typed functions for every query of `definition`, running on `connection`. */
export const makeDatabase = <Q extends Record<keyof Q, QueryTypes>>(
	connection: DbConnection,
	definition: DbDefinition,
): Database<Q> => {
	const root: Record<string, unknown> = {};
	for (const [name, query] of Object.entries(definition.queries)) {
		const path = name.split(".");
		let level = root;
		for (const folder of path.slice(0, -1))
			level = (level[folder] ??= {}) as Record<string, unknown>;
		level[path.at(-1)!] = makeQuery(connection, definition.name, name, query);
	}
	return root as Database<Q>;
};

export interface DatabaseLayerOptions {
	/** Apply pending migrations while the layer builds. Default: whether `migrateOn` is `startup`. */
	readonly migrate?: boolean;
}

/** What a generated database class has besides being a service. */
export interface DatabaseStatics<Self> {
	readonly definition: DbDefinition;
	/** The database on `connect`, migrated first unless `migrate: false`. */
	readonly layer: <E, R>(
		connect: Effect.Effect<DbConnection, E, R>,
		options?: DatabaseLayerOptions,
	) => Layer.Layer<Self, E | SqlError.SqlError | MigrationError, Exclude<R, Scope.Scope>>;
	/**
	 * Applies pending migrations now and gives their ids, for a database with
	 * `migrateOn: "call"`: from a route, a cron or a script of your own.
	 */
	readonly migrate: () => Effect.Effect<
		readonly string[],
		SqlError.SqlError | MigrationError,
		Self
	>;
	/**
	 * Runs `statements` so that all of them apply or none do, on every driver: in
	 * one transaction on SQLite and Postgres, as one batch on D1. A statement can't
	 * read what one before it gave, so guard a write with a `CHECK` constraint,
	 * whose failure (`ConstraintError`) rolls them all back. Gives a tuple: per
	 * statement its rows, or the count of rows it changed.
	 *
	 * ```ts
	 * const [order, taken] = yield* ShopDb.atomic([
	 * 	Statement.insert(Order, { productId, quantity }),
	 * 	ShopDb.takeStock.statement({ productId, quantity }),
	 * ]);
	 * ```
	 */
	readonly atomic: <const S extends readonly Statement<any, Self>[]>(
		statements: S,
	) => Effect.Effect<{ -readonly [K in keyof S]: StatementResult<S[K]> }, SqlError.SqlError, Self>;
	/**
	 * The database's **Native client**, Effect's `SqlClient`, for what the Models
	 * and query files don't cover. Not portable: its SQL is the dialect's own.
	 *
	 * ```ts
	 * const sql = yield* Main.native;
	 * yield* sql`VACUUM`;
	 * ```
	 */
	readonly native: Effect.Effect<SqlClient.SqlClient, never, Self>;
	/**
	 * On Postgres (`@effect/sql-pg`), its `PgClient`, with `LISTEN`/`NOTIFY` and
	 * JSON; `None` on PGlite and SQLite.
	 */
	readonly nativePg: Effect.Effect<Option.Option<PgClient>, never, Self>;
}

/** `transaction`, on every database class but a D1 one's. */
export interface TransactionStatic<Self> {
	/**
	 * Runs `effect` in one transaction: every Model call and query of this database
	 * inside it applies, or none when it fails or is interrupted. One inside another
	 * is a savepoint. D1 has no transactions, so a D1 database has `atomic` only;
	 * where the driver isn't known, it dies there with `DB_TRANSACTION`.
	 *
	 * ```ts
	 * yield* ShopDb.transaction(
	 * 	Effect.gen(function* () {
	 * 		const order = yield* Order.create({ productId, quantity });
	 * 		yield* ShopDb.takeStock({ productId, quantity });
	 * 		return order;
	 * 	}),
	 * );
	 * ```
	 */
	readonly transaction: <A, E, R>(
		effect: Effect.Effect<A, E, R>,
	) => Effect.Effect<A, E | SqlError.SqlError, R | Self>;
}

/** Accessors for every query of `definition`, through the database service `service`. */
const makeAccessors = (
	service: {
		readonly key: string;
		readonly use: (f: (db: any) => Effect.Effect<any, any, any>) => Effect.Effect<any, any, any>;
	},
	definition: DbDefinition,
) => {
	const root: Record<string, unknown> = {};
	for (const name of Object.keys(definition.queries)) {
		const path = name.split(".");
		let level = root;
		for (const folder of path.slice(0, -1))
			level = (level[folder] ??= {}) as Record<string, unknown>;
		level[path.at(-1)!] = Object.assign(
			(params?: unknown) => service.use((db) => path.reduce((at, key) => at[key], db)(params)),
			{ statement: queryStatement(service.key, definition, name) },
		);
	}
	return root;
};

/**
 * The statics of a database class on `driver`: a D1 one has no `transaction`,
 * as D1 has none. It writes atomically with `atomic([...])`.
 */
export type DriverStatics<Self, Driver extends DbDriver> = DatabaseStatics<Self> &
	([Driver] extends ["d1"] ? {} : TransactionStatic<Self>);

/**
 * What `space gen` knows of each database, by name: its queries, the tables its
 * migrations leave, and its driver. `.space/db.d.ts` adds to it, so the value
 * `Database.make` gives is typed with them.
 */
export interface DatabaseRegistry {}

/** A database's entry in `DatabaseRegistry`. */
export interface RegisteredDatabase {
	readonly queries: object;
	readonly tables: object;
	readonly driver: DbDriver;
}

type Registered<Name extends string> = Name extends keyof DatabaseRegistry
	? DatabaseRegistry[Name]
	: { readonly queries: {}; readonly tables: never; readonly driver: DbDriver };

/**
 * What an Effect that uses database `Name` needs: the database **Resource**,
 * so `App.make` can tell an App that uses it from its `uses`, and the schema its
 * migrations leave, so a Model that drifts from it is a type error.
 */
export interface DatabaseId<
	Name extends string,
	Tables = never,
> extends ResourceId<`database:${Name}`> {
	readonly "~spacefn/tables": Tables;
}

/**
 * Database `Name` as its queries and statics: `yield* Main.listTodos()`,
 * `Main.transaction(...)`, `Main.layer(connection)`.
 */
export type DatabaseOf<Name extends string, R = Registered<Name>> = R extends {
	readonly queries: infer Q extends Record<keyof Q, QueryTypes>;
	readonly tables: infer T;
	readonly driver: infer Driver extends DbDriver;
}
	? Context.Service<DatabaseId<Name, T>, Database<Q>> &
			DatabaseAccessors<Database<Q>, DatabaseId<Name, T>> &
			DriverStatics<DatabaseId<Name, T>, Driver>
	: never;

/** Any generated database class, as the manifest and the targets see it. */
export type DatabaseClass = Context.Key<any, any> & DatabaseStatics<any>;

/**
 * Gives `service` its database: the accessors for each query of `definition`
 * and the statics (`layer`, `migrate`, `atomic`, `transaction`, `native`).
 */
const attach = <S extends Context.Service<any, any>>(service: S, definition: DbDefinition) => {
	const layer: DatabaseStatics<any>["layer"] = (connect, options = {}) =>
		Layer.effect(
			service,
			Effect.gen(function* () {
				const connection = yield* connect;
				if (options.migrate ?? (definition.migrateOn ?? "startup") === "startup")
					yield* applyMigrations(connection, definition.migrations);
				const db = makeDatabase(connection, definition);
				connections.set(db, connection);
				return db;
			}),
		);
	const migrate: DatabaseStatics<any>["migrate"] = () =>
		Effect.gen(function* () {
			const db = yield* service;
			return yield* applyMigrations(connections.get(db as object)!, definition.migrations);
		});
	const transaction: TransactionStatic<any>["transaction"] = (effect) =>
		Effect.gen(function* () {
			const db = yield* service;
			const run = connections.get(db as object)!.transaction;
			return yield* run
				? Effect.mapError(deferring(run, effect), (error) =>
						SqlError.isSqlError(error) ? sameReason(error) : error,
					)
				: Effect.die(
						new SpaceError({
							code: "DB_TRANSACTION",
							message: `Database ${definition.name} is on D1, which has no transactions`,
							hint: 'Use one query file with RETURNING, or driver "durable-object" or dialect "postgres" for work that must be atomic.',
						}),
					);
		});
	const atomic: DatabaseStatics<any>["atomic"] = (statements) =>
		Effect.gen(function* () {
			for (const statement of statements as readonly unknown[])
				if (!isStatement(statement) || statement.db !== service.key)
					return yield* Effect.die(
						new Error(
							`${definition.name}.atomic: each statement must be built for this database, as Statement.insert(Model, …) or <Db>.<query>.statement(…)`,
						),
					);
			const db = yield* service;
			const connection = connections.get(db as object)!;
			const prepared = yield* Effect.forEach(statements, (s) => s.prepare(connection));
			const results = yield* guarded(
				connection,
				connection.atomic(prepared.map((p) => p.statement)),
			);
			return yield* Effect.forEach(prepared, (p, i) => p.read(results[i]!));
		}) as never;
	const native: DatabaseStatics<any>["native"] = service.use((db) =>
		Effect.succeed(connections.get(db as object)!.sql),
	);
	const nativePg: DatabaseStatics<any>["nativePg"] = Effect.map(native, (sql) =>
		PG_CLIENT in sql ? Option.some(sql as unknown as PgClient) : Option.none(),
	);
	return Object.assign(service, makeAccessors(service, definition), {
		definition,
		layer,
		migrate,
		atomic,
		transaction,
		native,
		nativePg,
	} satisfies DatabaseStatics<any> & TransactionStatic<any>);
};

/**
 * A database service with its queries and statics, for tests and Observe's own
 * database. An app's databases are the values `Database.make` gives in
 * `config/db.ts`, which `space gen` fills in.
 *
 * ```ts
 * class NotesDb extends database<NotesDb, Queries>()({ name: "notes", migrations, queries }) {}
 * ```
 */
export const database =
	<Self, Q extends Record<keyof Q, QueryTypes>, Driver extends DbDriver = DbDriver>() =>
	(definition: DbDefinition) =>
		attach(
			Context.Service<Self, Database<Q>>()(`spacefn/db/${definition.name}`),
			definition,
		) as unknown as Context.ServiceClass<Self, `spacefn/db/${string}`, Database<Q>> &
			DatabaseAccessors<Database<Q>, Self> &
			DriverStatics<Self, Driver>;

/**
 * Fills in a database from `Database.make` with what `space gen` read from
 * `database/<name>/`: its migrations and queries. `.space/db/<name>.ts` calls it.
 */
export const defineDatabase = <D extends object>(db: D, definition: DbDefinition): D =>
	attach(db as unknown as Context.Service<any, any>, definition) as unknown as D;
