import { SqliteClient } from "@effect/sql-sqlite-node";
import { describe, expect, it } from "@effect/vitest";
import { Cause, Duration, Effect, Exit, Layer, Option, Schema } from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient, SqlError } from "effect/sql";

import { guarded, sameReason, transactional } from "../src/db/connection.ts";
import { buildQuery, Bytes, database } from "../src/db/database.ts";
import * as Job from "../src/jobs/job.ts";
import { Queue, QueueError, QueueInbox } from "../src/services/queue.ts";

// Shaped like a generated `.space/db/main.ts`.
const migrations = [
	{
		id: "0001_todos",
		sql: "CREATE TABLE todos (id INTEGER PRIMARY KEY, title TEXT NOT NULL, note TEXT, done INTEGER NOT NULL DEFAULT 0, icon BLOB);",
	},
] as const;

const queries = {
	listTodos: {
		mode: "many",
		columns: { id: "number", title: "string", note: "string?", done: "boolean" },
		parts: [
			{ sql: "SELECT id, title, note, done FROM todos WHERE 1 = 1", params: [], gate: null },
			{ sql: "AND done = ?", params: ["done"], gate: ["done"] },
			{ sql: "ORDER BY id", params: [], gate: null },
		],
	},
	findTodo: {
		mode: "one",
		columns: { title: "string", icon: "bytes?" },
		parts: [{ sql: "SELECT title, icon FROM todos WHERE id = ?", params: ["id"], gate: null }],
	},
	addTodo: {
		mode: "exec",
		columns: {},
		parts: [
			{
				sql: "INSERT INTO todos (title, note, done, icon) VALUES (?, ?, ?, ?)",
				params: ["title", "note", "done", "icon"],
				gate: null,
			},
		],
	},
	badRow: {
		mode: "many",
		columns: { title: "number" },
		parts: [{ sql: "SELECT title FROM todos", params: [], gate: null }],
	},
	// queries/todos/mark-done.sql and queries/todos/stats/count-done.sql
	"todos.markDone": {
		mode: "exec",
		columns: {},
		parts: [{ sql: "UPDATE todos SET done = 1 WHERE id = ?", params: ["id"], gate: null }],
	},
	"todos.stats.countDone": {
		mode: "one",
		columns: { n: "number" },
		parts: [{ sql: "SELECT count(*) AS n FROM todos WHERE done = 1", params: [], gate: null }],
	},
} as const;

interface Row {
	readonly id: number;
	readonly title: string;
	readonly note: string | null;
	readonly done: boolean;
}
interface Queries {
	listTodos: { params: { readonly done?: boolean }; row: Row; mode: "many" };
	findTodo: {
		params: { readonly id: number };
		row: { readonly title: string; readonly icon: Uint8Array | null };
		mode: "one";
	};
	addTodo: {
		params: {
			readonly title: string;
			readonly note: string | null;
			readonly done: boolean;
			readonly icon: Uint8Array | null;
		};
		row: never;
		mode: "exec";
	};
	badRow: { params: Record<string, never>; row: { readonly title: number }; mode: "many" };
	"todos.markDone": { params: { readonly id: number }; row: never; mode: "exec" };
	"todos.stats.countDone": {
		params: Record<string, never>;
		row: { readonly n: number };
		mode: "one";
	};
}

class MainDb extends database<MainDb, Queries>()({ name: "main", migrations, queries }) {}

class LaterDb extends database<LaterDb, Queries>()({
	name: "later",
	migrations,
	queries,
	migrateOn: "call",
}) {}

const Sqlite = SqliteClient.layer({ filename: ":memory:" }).pipe(Layer.provide(Reactivity.layer));
const connect = Effect.gen(function* () {
	return transactional(yield* SqlClient.SqlClient);
});
const Main = MainDb.layer(connect).pipe(Layer.provide(Sqlite));

describe("database", () => {
	it("reads a blob as a Uint8Array from every driver's shape", () => {
		const decode = Schema.decodeUnknownSync(Bytes);
		// Postgres and DO SQLite, libSQL, D1.
		for (const blob of [new Uint8Array([1, 2]), new Uint8Array([1, 2]).buffer, [1, 2]])
			expect(decode(blob)).toEqual(new Uint8Array([1, 2]));
	});

	it.effect("migrates on build and runs typed queries", () =>
		Effect.gen(function* () {
			const db = yield* MainDb;
			yield* db.addTodo({ title: "Write", note: null, done: true, icon: null });
			yield* db.addTodo({ title: "Ship", note: "soon", done: false, icon: new Uint8Array([1, 2]) });

			expect(yield* db.listTodos()).toEqual([
				{ id: 1, title: "Write", note: null, done: true },
				{ id: 2, title: "Ship", note: "soon", done: false },
			]);
			expect(yield* db.listTodos({ done: false })).toEqual([
				{ id: 2, title: "Ship", note: "soon", done: false },
			]);
			expect(yield* db.findTodo({ id: 2 })).toEqual(
				Option.some({ title: "Ship", icon: new Uint8Array([1, 2]) }),
			);
			expect(yield* db.findTodo({ id: 9 })).toEqual(Option.none());
		}).pipe(Effect.provide(Main)),
	);

	it.effect("runs each query as a static of the class, namespaces included", () =>
		Effect.gen(function* () {
			yield* MainDb.addTodo({ title: "a", note: null, done: true, icon: null });
			expect(yield* MainDb.listTodos()).toEqual([{ id: 1, title: "a", note: null, done: true }]);
			expect(yield* MainDb.todos.stats.countDone()).toEqual(Option.some({ n: 1 }));
		}).pipe(Effect.provide(Main)),
	);

	it.effect("nests the queries of a folder under its name", () =>
		Effect.gen(function* () {
			const db = yield* MainDb;
			yield* db.addTodo({ title: "Write", note: null, done: false, icon: null });
			yield* db.todos.markDone({ id: 1 });
			expect(yield* db.todos.stats.countDone()).toEqual(Option.some({ n: 1 }));
			// @ts-expect-error the dotted name is only in the generated data
			expect(db["todos.markDone"]).toBeUndefined();
			const typesOnly = () => {
				// @ts-expect-error a folder is not a query
				db.todos();
				// @ts-expect-error markDone needs its id
				db.todos.markDone();
			};
			expect(typesOnly).toBeTypeOf("function");
		}).pipe(Effect.provide(Main)),
	);

	it.effect("dies when rows don't match the generated types", () =>
		Effect.gen(function* () {
			const db = yield* MainDb;
			yield* db.addTodo({ title: "Write", note: null, done: false, icon: null });
			const exit = yield* Effect.exit(db.badRow());
			expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
			expect(String(Exit.isFailure(exit) && Cause.squash(exit.cause))).toContain(
				"Query main.badRow returned rows that don't match its generated types",
			);
		}).pipe(Effect.provide(Main)),
	);

	it.effect("migrates only on migrate() with migrateOn: call", () =>
		Effect.gen(function* () {
			const db = yield* LaterDb;
			expect((yield* Effect.flip(db.listTodos()))._tag).toBe("SqlError");
			expect(yield* LaterDb.migrate()).toEqual(["0001_todos"]);
			expect(yield* LaterDb.migrate()).toEqual([]);
			expect(yield* db.listTodos()).toEqual([]);
		}).pipe(Effect.provide(LaterDb.layer(connect).pipe(Layer.provide(Sqlite)))),
	);

	it.effect("skips migrations with migrate: false", () =>
		Effect.gen(function* () {
			const db = yield* MainDb;
			const error = yield* Effect.flip(db.listTodos());
			expect(error._tag).toBe("SqlError");
		}).pipe(Effect.provide(MainDb.layer(connect, { migrate: false }).pipe(Layer.provide(Sqlite)))),
	);

	it("types each query's params and result", () => {
		const check = Effect.gen(function* () {
			const db = yield* MainDb;
			// @ts-expect-error id is required
			yield* db.findTodo();
			// @ts-expect-error title must be a string
			yield* db.addTodo({ title: 1, note: null, done: false, icon: null });
			const rows: ReadonlyArray<Row> = yield* db.listTodos();
			const one: Option.Option<{ readonly title: string }> = yield* db.findTodo({ id: 1 });
			return [rows, one];
		});
		expect(check).toBeDefined();
	});
});

describe("transaction", () => {
	it.effect("keeps every query of one that succeeds and none of one that fails", () =>
		Effect.gen(function* () {
			const add = (title: string) => MainDb.addTodo({ title, note: null, done: false, icon: null });
			yield* MainDb.transaction(Effect.andThen(add("a"), add("b")));
			const failed = yield* Effect.exit(
				MainDb.transaction(Effect.andThen(add("c"), Effect.fail("stop" as const))),
			);
			expect(failed).toEqual(Exit.fail("stop"));
			expect((yield* MainDb.listTodos()).map((todo) => todo.title)).toEqual(["a", "b"]);
		}).pipe(Effect.provide(Main)),
	);

	describe("with a Job dispatched inside", () => {
		const Emails = Queue.make("emails");
		const Mailer = Job.Class("Mailer")({ to: Schema.String }, { queue: Emails }, () => Effect.void);
		const queues = Emails.layer.pipe(Layer.provideMerge(Queue.memory));
		const add = (title: string) => MainDb.addTodo({ title, note: null, done: false, icon: null });
		const sent = Effect.gen(function* () {
			const messages = yield* (yield* QueueInbox).messages;
			return messages.map((message) => (message.body as { payload: { to: string } }).payload.to);
		});

		it.effect("sends it once the transaction commits, and not when it rolls back", () =>
			Effect.gen(function* () {
				yield* MainDb.transaction(
					Effect.gen(function* () {
						yield* add("a");
						yield* Mailer.dispatch({ to: "ada" });
						// Not yet: a worker would not find the row.
						expect(yield* sent).toEqual([]);
					}),
				);
				expect(yield* sent).toEqual(["ada"]);
				yield* Effect.exit(
					MainDb.transaction(
						Effect.andThen(Mailer.dispatch({ to: "bob" }), Effect.fail("stop" as const)),
					),
				);
				expect(yield* sent).toEqual(["ada"]);
				// Outside a transaction, at once.
				yield* Mailer.dispatch({ to: "cy" });
				expect(yield* sent).toEqual(["ada", "cy"]);
			}).pipe(Effect.provide(Layer.mergeAll(Main, queues))),
		);

		it.effect("keeps an inner transaction's Jobs for the outer commit", () =>
			Effect.gen(function* () {
				const inner = (to: string, then: Effect.Effect<void, "stop">) =>
					MainDb.transaction(Effect.andThen(Mailer.dispatch({ to }), then));
				yield* MainDb.transaction(
					Effect.gen(function* () {
						yield* inner("kept", Effect.void);
						// Rolled back to its savepoint: its Job goes with it.
						yield* Effect.exit(inner("undone", Effect.fail("stop" as const)));
						expect(yield* sent).toEqual([]);
					}),
				);
				expect(yield* sent).toEqual(["kept"]);
				// The outer one rolling back takes the inner one's Jobs too.
				yield* Effect.exit(
					MainDb.transaction(Effect.andThen(inner("lost", Effect.void), Effect.fail("stop"))),
				);
				expect(yield* sent).toEqual(["kept"]);
			}).pipe(Effect.provide(Layer.mergeAll(Main, queues))),
		);

		it.effect("dies when a Job can't be sent after the commit, with the rows kept", () => {
			const down = Layer.succeed(Queue, {
				send: (queue) => Effect.fail(new QueueError({ queue, message: "queue down" })),
			});
			return Effect.gen(function* () {
				const exit = yield* Effect.exit(
					MainDb.transaction(Effect.andThen(add("a"), Mailer.dispatch({ to: "ada" }))),
				);
				expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
				expect(yield* MainDb.listTodos()).toHaveLength(1);
			}).pipe(Effect.provide(Layer.mergeAll(Main, Emails.layer.pipe(Layer.provide(down)))));
		});
	});

	it.effect("dies with DB_TRANSACTION on a connection without transactions, as D1 is", () =>
		Effect.gen(function* () {
			const exit = yield* Effect.exit(MainDb.transaction(MainDb.listTodos()));
			expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toMatchObject({
				code: "DB_TRANSACTION",
			});
		}).pipe(
			Effect.provide(
				MainDb.layer(
					Effect.map(connect, (connection) => ({ ...connection, transaction: undefined })),
				).pipe(Layer.provide(Sqlite)),
			),
		),
	);
});

describe("statement errors", () => {
	const failure = (tag: "UnknownError" | "ConstraintError", message: string) =>
		new SqlError.SqlError({
			reason: new SqlError[tag]({ cause: new Error("D1_ERROR", { cause: new Error(message) }) }),
		});

	it("names a unique violation the same on every SQLite driver", () => {
		for (const tag of ["UnknownError", "ConstraintError"] as const) {
			const { reason } = sameReason(
				failure(tag, "UNIQUE constraint failed: todos.title: SQLITE_CONSTRAINT"),
			);
			expect(reason).toMatchObject({ _tag: "UniqueViolation", constraint: "todos.title" });
		}
		expect(
			sameReason(failure("UnknownError", "NOT NULL constraint failed: todos.title")).reason._tag,
		).toBe("ConstraintError");
		expect(sameReason(failure("UnknownError", "no such table: nope")).reason._tag).toBe(
			"UnknownError",
		);
	});

	it.effect("gives a duplicate from a query file as a UniqueViolation", () =>
		Effect.gen(function* () {
			const { sql } = transactional(yield* SqlClient.SqlClient);
			yield* sql.unsafe("CREATE UNIQUE INDEX todos_title ON todos (title)");
			const add = MainDb.addTodo({ title: "a", note: null, done: false, icon: null });
			yield* add;
			const error = yield* Effect.flip(add);
			expect(error.reason).toMatchObject({ _tag: "UniqueViolation", constraint: "todos.title" });
		}).pipe(Effect.provide(Layer.provideMerge(MainDb.layer(connect), Sqlite))),
	);

	it.live("stops a statement at the connection's timeout", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(guarded({ timeout: Duration.millis(5) }, Effect.never));
			expect(error.reason._tag).toBe("StatementTimeoutError");
			expect(yield* guarded({}, Effect.succeed(1))).toBe(1);
		}),
	);
});

describe("buildQuery", () => {
	it("leaves out gated parts whose parameters are missing and encodes booleans", () => {
		expect(buildQuery(queries.listTodos, {})).toEqual({
			sql: "SELECT id, title, note, done FROM todos WHERE 1 = 1\nORDER BY id",
			values: [],
		});
		expect(buildQuery(queries.listTodos, { done: true })).toEqual({
			sql: "SELECT id, title, note, done FROM todos WHERE 1 = 1\nAND done = ?\nORDER BY id",
			values: [1],
		});
	});
});
