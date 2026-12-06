import { Duration, Effect } from "effect";
import { SqlError, type SqlClient } from "effect/sql";

/** The SQL a connection speaks. */
export type DbDialect = "sqlite" | "postgres";

/** One SQL statement with positional (`?`) parameters. */
export interface SqlStatement {
	readonly sql: string;
	readonly params?: readonly unknown[];
}

/**
 * A database as spacefn uses it: Effect's `SqlClient` for queries, plus a way
 * to run statements atomically. D1 has no transactions, only atomic batches,
 * so each target says how.
 */
export interface DbConnection {
	readonly dialect: DbDialect;
	readonly sql: SqlClient.SqlClient;
	/** Runs every statement, or none of them. */
	readonly atomic: (statements: readonly SqlStatement[]) => Effect.Effect<void, SqlError.SqlError>;
	/**
	 * Runs `effect` in one transaction: its statements all apply, or none when it
	 * fails or is interrupted. Not there on D1, which has no transactions.
	 */
	readonly transaction?: SqlClient.SqlClient["withTransaction"] | undefined;
	/** How long one statement of a Model or query file may take. A migration has no limit. */
	readonly timeout?: Duration.Duration | undefined;
}

const UNIQUE = /UNIQUE constraint failed: (.+?)(?:: SQLITE|$)/m;

/**
 * The same reason for the same failure on every driver. D1 and Durable Object
 * SQLite give every failure as `UnknownError`, and libSQL a unique violation as a
 * `ConstraintError`: SQLite's own message says which it was.
 */
export const sameReason = (error: SqlError.SqlError): SqlError.SqlError => {
	const { reason } = error;
	if (reason._tag !== "UnknownError" && reason._tag !== "ConstraintError") return error;
	let text = "";
	for (let at: unknown = reason.cause, i = 0; at && i < 4; i++) {
		const { message } = at as { message?: unknown };
		if (typeof message === "string") text += `${message}\n`;
		at = (at as { cause?: unknown }).cause;
	}
	const props = { cause: reason.cause, message: reason.message, operation: reason.operation };
	const unique = UNIQUE.exec(text);
	if (unique)
		return new SqlError.SqlError({
			reason: new SqlError.UniqueViolation({ ...props, constraint: unique[1] as string }),
		});
	if (reason._tag === "UnknownError" && text.includes("constraint failed"))
		return new SqlError.SqlError({ reason: new SqlError.ConstraintError(props) });
	return error;
};

/**
 * One statement of a Model or a query file, as App code sees it: stopped at the
 * connection's `timeout`, and failing with {@link sameReason}.
 */
export const guarded = <A, R>(
	connection: Pick<DbConnection, "timeout">,
	statement: Effect.Effect<A, SqlError.SqlError, R>,
): Effect.Effect<A, SqlError.SqlError, R> => {
	const { timeout } = connection;
	const limited =
		timeout === undefined
			? statement
			: Effect.timeoutOrElse(statement, {
					duration: timeout,
					orElse: () =>
						Effect.fail(
							new SqlError.SqlError({
								reason: new SqlError.StatementTimeoutError({
									cause: undefined,
									message: `No answer from the database in ${Duration.format(timeout)}`,
									operation: "execute",
								}),
							}),
						),
				});
	return Effect.mapError(limited, sameReason);
};

const skip = (sql: string, i: number): number => {
	const char = sql[i];
	if (char === "'" || char === '"') {
		let end = i + 1;
		while (end < sql.length) {
			if (sql[end] === char) {
				if (sql[end + 1] !== char) return end + 1;
				end += 2;
			} else end++;
		}
		return sql.length;
	}
	if (char === "-" && sql[i + 1] === "-") {
		const end = sql.indexOf("\n", i);
		return end === -1 ? sql.length : end;
	}
	if (char === "/" && sql[i + 1] === "*") {
		const end = sql.indexOf("*/", i + 2);
		return end === -1 ? sql.length : end + 2;
	}
	return i;
};

/**
 * `?` placeholders as the dialect wants them: `$1`, `$2`… on Postgres. A `?`
 * inside a string, a quoted name or a comment is left alone.
 */
export const placeholders = (dialect: DbDialect, sql: string): string => {
	if (dialect === "sqlite" || !sql.includes("?")) return sql;
	let out = "";
	let n = 0;
	let i = 0;
	while (i < sql.length) {
		const end = skip(sql, i);
		if (end > i) {
			out += sql.slice(i, end);
			i = end;
			continue;
		}
		const char = sql[i] as string;
		out += char === "?" ? "$" + String(++n) : char;
		i++;
	}
	return out;
};

/**
 * Runs one statement with positional (`?`) parameters on `connection`. One without
 * parameters runs as written, so a `?` in it (Postgres' jsonb operator) stays.
 */
export const unsafe = <A extends object = Record<string, unknown>>(
	connection: Pick<DbConnection, "dialect" | "sql">,
	statement: SqlStatement,
) =>
	connection.sql.unsafe<A>(
		statement.params?.length ? placeholders(connection.dialect, statement.sql) : statement.sql,
		(statement.params ?? []) as unknown[],
	);

/** A connection whose atomic unit is a transaction: libSQL, SQLite, DO SQLite with `storage`, Postgres. */
export const transactional = (
	sql: SqlClient.SqlClient,
	dialect: DbDialect = "sqlite",
	options: Pick<DbConnection, "timeout"> = {},
): DbConnection => ({
	dialect,
	sql,
	transaction: sql.withTransaction,
	timeout: options.timeout,
	atomic: (statements) =>
		sql.withTransaction(
			Effect.forEach(statements, (s) => unsafe({ dialect, sql }, s), { discard: true }),
		),
});
