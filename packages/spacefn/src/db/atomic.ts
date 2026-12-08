import type { Effect } from "effect";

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
