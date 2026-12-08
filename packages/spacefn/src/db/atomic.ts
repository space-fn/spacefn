import { Effect } from "effect";
import type { Statement as Sql } from "effect/sql";

import type { AtomicResult, DbConnection, SqlStatement } from "./connection.ts";

export const TypeId = "~spacefn/statement";

/** A statement's SQL for one connection, and how to read what it gave. */
export interface Prepared<A> {
	readonly statement: SqlStatement;
	readonly read: (result: AtomicResult) => Effect.Effect<A>;
}

/**
 * One write for a database's `atomic([...])`, built but not run. `A` is what it
 * gives: rows, or the count of rows it changed. `Db` is the database it runs on.
 */
export interface Statement<A, Db> {
	readonly [TypeId]: { readonly a: (_: never) => A; readonly db: (_: Db) => Db };
	/** The key of the database class it runs on. */
	readonly db: string;
	readonly prepare: (connection: DbConnection) => Effect.Effect<Prepared<A>>;
}

/** What statement `S` gives in `atomic`'s tuple. */
export type StatementResult<S> = S extends Statement<infer A, any> ? A : never;

/** A statement from its database's key and how to prepare it. */
export const makeStatement = <A, Db>(
	db: string,
	prepare: (connection: DbConnection) => Effect.Effect<Prepared<A>>,
): Statement<A, Db> => ({ [TypeId]: undefined as never, db, prepare });

/** Whether `value` is a statement, so `atomic` can refuse anything else. */
export const isStatement = (value: unknown): value is Statement<unknown, unknown> =>
	typeof value === "object" && value !== null && TypeId in value;

/**
 * `value`, a write that `yield*` runs, made a statement as well, so `atomic([...])`
 * collects it without running it: `Order.create(input)`, `query.update(changes)`.
 */
export const withStatement = <T extends object, A, Db>(
	value: T,
	statement: Statement<A, Db>,
): T & Statement<A, Db> => Object.assign(value, statement);

/** A bulk write as a statement on database `db`: it gives how many rows it changed. */
export const counted = <Db>(
	db: string,
	build: (sql: Sql.Constructor) => Effect.Effect<Sql.Fragment>,
): Statement<number, Db> =>
	makeStatement(db, (connection) =>
		Effect.map(build(connection.sql), (fragment) => {
			const [sql, params] = (fragment as Sql.Statement<unknown>).compile();
			return {
				statement: { sql, params },
				read: (result: AtomicResult) =>
					Effect.succeed(typeof result === "number" ? result : result.length),
			};
		}),
	);
