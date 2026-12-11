import { existsSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "@effect/vitest";
import {
	ConfigProvider,
	DateTime,
	Effect,
	Layer,
	Option,
	Redacted,
	Schema,
	type Scope,
} from "effect";

import { placeholders, unsafe, type DbConnection } from "../src/db/connection.ts";
import { database } from "../src/db/database.ts";
import { applyMigrations, migrationStatus } from "../src/db/migrate.ts";
import * as Model from "../src/db/model/index.ts";
import { databaseUrlKey, pglite, postgresOrPglite } from "../src/db/pglite.ts";
import { isPooler, postgres, withTls } from "../src/db/postgres.ts";
import { Database } from "../src/db/resource.ts";
import { compileScript, Migration } from "../src/sql/schema/index.ts";
import { memoryPostgres } from "../src/testing/platform.ts";

describe("placeholders", () => {
	it("numbers ? as $n on Postgres and leaves SQLite alone", () => {
		const sql = "SELECT * FROM t WHERE a = ? AND b = ?";
		expect(placeholders("sqlite", sql)).toBe(sql);
		expect(placeholders("postgres", sql)).toBe("SELECT * FROM t WHERE a = $1 AND b = $2");
	});

	it("skips strings, quoted names and comments", () => {
		expect(
			placeholders(
				"postgres",
				`SELECT '?', 'it''s ?', "col?" FROM t -- why?\nWHERE a = ? /* or ? */ AND b = ?`,
			),
		).toBe(`SELECT '?', 'it''s ?', "col?" FROM t -- why?\nWHERE a = $1 /* or ? */ AND b = $2`);
	});

	it("skips dollar-quoted and escape strings", () => {
		expect(
			placeholders("postgres", String.raw`SELECT $$is it ?$$, $q$?$q$, E'it\'s ?' WHERE a = ?`),
		).toBe(String.raw`SELECT $$is it ?$$, $q$?$q$, E'it\'s ?' WHERE a = $1`);
	});
});

describe("databaseUrlKey", () => {
	it("gives main Laravel Cloud's DATABASE_URL and another database a suffixed key", () => {
		expect(databaseUrlKey("main")).toBe("DATABASE_URL");
		expect(databaseUrlKey("analytics")).toBe("DATABASE_URL_ANALYTICS");
		expect(databaseUrlKey("event-log")).toBe("DATABASE_URL_EVENT_LOG");
	});
});

describe("isPooler", () => {
	const pooler = (url: string) => isPooler(Redacted.make(url));

	it("finds Neon's pooled host, which can't keep prepared statements", () => {
		expect(pooler("postgres://u:p@ep-cool-name-123-pooler.us-east-2.aws.neon.tech/db")).toBe(true);
		expect(pooler("postgres://u:p@ep-cool-name-123.us-east-2.aws.neon.tech/db")).toBe(false);
		expect(pooler("postgres://u:p@db.example.com/pooler")).toBe(false);
		expect(pooler("not a url")).toBe(false);
	});
});

describe("postgresOrPglite", () => {
	it.live(
		"opens pglite in the data folder when the URL is unset",
		() =>
			Effect.gen(function* () {
				const dir = yield* Effect.promise(() => mkdtemp(join(tmpdir(), "space-pg-")));
				const db = yield* postgresOrPglite(
					{ name: "main", binding: "DB_MAIN" },
					Effect.succeed(join(dir, "main")),
				);
				const rows = yield* db.sql.unsafe<{ one: number }>("SELECT 1 AS one");
				expect(rows).toEqual([{ one: 1 }]);
				expect(existsSync(join(dir, "main"))).toBe(true);
			}).pipe(Effect.scoped, Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({})))),
		30_000,
	);
});

describe("withTls", () => {
	const made = (url: string, ssl?: boolean) => Redacted.value(withTls(Redacted.make(url), ssl));

	it("asks for TLS when neither the URL nor ssl says", () => {
		expect(made("postgres://u:p@db.example/app")).toBe(
			"postgres://u:p@db.example/app?sslmode=prefer",
		);
		expect(made("postgres://u:p@db.example/app?connect_timeout=3")).toBe(
			"postgres://u:p@db.example/app?connect_timeout=3&sslmode=prefer",
		);
	});

	it("leaves a URL with an sslmode, or with ssl set, as it is", () => {
		for (const url of ["postgres://h/app?sslmode=disable", "postgres://h/app?a=1&sslmode=require"])
			expect(made(url)).toBe(url);
		expect(made("postgres://h/app", true)).toBe("postgres://h/app");
		expect(made("postgres://h/app", false)).toBe("postgres://h/app");
	});
});

describe("Database.make", () => {
	it("takes a Postgres dialect and its drivers", () => {
		expect(() => Database.make("shop", { dialect: "postgres", driver: "postgres" })).not.toThrow();
		expect(() =>
			Database.make("shop", { dialect: "postgres", driver: "d1" as "postgres" }),
		).toThrow(/driver d1/);
		expect(() => Database.make("shop", { driver: "postgres" as "d1" })).toThrow(/driver postgres/);
	});
});

const createShops = Migration.make((schema) =>
	schema.create("shops", (t) => {
		t.id();
		t.string("slug").unique();
		t.string("name");
		t.boolean("open").default(true);
		t.json("tags").nullable();
		t.timestamps();
	}),
);
const migrations = [
	{ id: "2026_01_01_000000_create_shops", sql: compileScript(createShops.ops, "postgres") },
] as const;

const queries = {
	openShops: {
		mode: "many",
		columns: { slug: "string", open: "boolean" },
		parts: [
			{
				sql: "SELECT slug, open FROM shops WHERE open = ? AND slug <> '?'",
				params: ["open"],
				gate: null,
			},
			{ sql: "ORDER BY slug", params: [], gate: null },
		],
	},
} as const;

class ShopDb extends database<
	ShopDb,
	{ openShops: { params: { open: boolean }; row: { slug: string; open: boolean }; mode: "many" } }
>()({ name: "shop", migrations, queries } as never) {}

class Shop extends Model.Class<Shop>("Shop")(
	{
		id: Model.Id,
		slug: Schema.String,
		name: Schema.String,
		open: Model.Bool,
		tags: Model.JsonFromString(Schema.Array(Schema.String)),
		createdAt: Model.CreatedAt,
		updatedAt: Model.UpdatedAt,
	},
	{ table: "shops", db: ShopDb },
) {}

/** The same Model and query calls, on any Postgres connection. */
const roundTrip = (
	connect: Effect.Effect<DbConnection, unknown, Scope.Scope>,
	{ pg }: { readonly pg: boolean },
) =>
	Effect.gen(function* () {
		const acme = yield* Shop.create({ slug: "acme", name: "Acme", open: true, tags: ["a"] });
		expect(acme.id).toBe(1);
		expect(DateTime.isDateTime(acme.createdAt)).toBe(true);
		yield* Shop.create({ slug: "shut", name: "Shut", open: false, tags: [] });

		const found = yield* Shop.query().where(Shop.slug.eq("acme")).firstOrFail();
		expect(found.open).toBe(true);
		expect(found.tags).toEqual(["a"]);

		const rows = yield* ShopDb.openShops({ open: false });
		expect(rows).toEqual([{ slug: "shut", open: false }]);

		// The Native clients: Effect's SqlClient, and on a server its PgClient.
		const sql = yield* ShopDb.native;
		expect(yield* sql<{ n: number }>`SELECT count(*)::int AS n FROM shops`).toEqual([{ n: 2 }]);
		const client = yield* ShopDb.nativePg;
		expect(Option.isSome(client)).toBe(pg);
		if (Option.isSome(client)) expect(typeof client.value.listen).toBe("function");
	}).pipe(Effect.provide(ShopDb.layer(connect).pipe(Layer.fresh)));

/** Values Postgres has and SQLite doesn't, in the shape a Model's field takes. */
const values = (connect: Effect.Effect<DbConnection, unknown, Scope.Scope>) =>
	Effect.gen(function* () {
		const db = yield* connect;
		const [row] = yield* unsafe(db, {
			sql: `SELECT 12.50::numeric AS price, 12345678901234567890.5::numeric AS huge,
				'infinity'::timestamptz AS never, '-infinity'::timestamp AS always,
				9007199254740993::int8 AS big`,
		});
		expect(row).toEqual({
			price: 12.5,
			huge: "12345678901234567890.5",
			never: "infinity",
			always: "-infinity",
			big: "9007199254740993",
		});
		const [back] = yield* unsafe(db, {
			sql: "SELECT ?::numeric AS price, ?::timestamptz AS never",
			params: [12.5, "infinity"],
		});
		expect(back).toEqual({ price: 12.5, never: "infinity" });
	}).pipe(Effect.scoped);

describe("Postgres on pglite", () => {
	it.live(
		"applies the schema builder's Postgres migrations, once",
		() =>
			Effect.gen(function* () {
				const db = yield* pglite();
				expect(yield* applyMigrations(db, migrations)).toEqual([migrations[0].id]);
				expect(yield* applyMigrations(db, migrations)).toEqual([]);
				const status = yield* migrationStatus(db, migrations);
				expect(status.migrations).toEqual([{ id: migrations[0].id, state: "applied" }]);
			}).pipe(Effect.scoped),
		30_000,
	);

	it.live("runs Models and .sql queries", () => roundTrip(memoryPostgres(), { pg: false }), 30_000);

	it.live(
		"gives numeric as a number and infinity as it is written",
		() => values(pglite()),
		30_000,
	);

	it.live(
		"keeps jsonb's ? operator in a statement without parameters",
		() =>
			Effect.gen(function* () {
				const db = yield* pglite();
				const [row] = yield* unsafe<{ has: boolean }>(db, {
					sql: `SELECT '{"a":1}'::jsonb ? 'a' AS has`,
				});
				expect(row?.has).toBe(true);
			}).pipe(Effect.scoped),
		30_000,
	);
});

// A real server, when one is given: SPACE_TEST_PG_URL=postgres://user:password@host:5432/db.
const url = process.env.SPACE_TEST_PG_URL;

describe.skipIf(!url)("Postgres on a server", () => {
	it.live(
		"runs Models and .sql queries over the wire",
		() =>
			roundTrip(
				Effect.gen(function* () {
					const db = yield* postgres({ url: Redacted.make(url!), maxConnections: 2 });
					yield* db.sql.unsafe("DROP TABLE IF EXISTS shops, space_migrations CASCADE");
					yield* applyMigrations(db, migrations);
					return db;
				}),
				{ pg: true },
			),
		30_000,
	);

	it.live(
		"gives numeric as a number and infinity as it is written",
		() => values(postgres({ url: Redacted.make(url!), maxConnections: 1 })),
		30_000,
	);

	it.live(
		"opens main at DATABASE_URL",
		() =>
			Effect.gen(function* () {
				const db = yield* postgresOrPglite(
					{ name: "main", binding: "DB_MAIN" },
					Effect.die("pglite should not open"),
				);
				const rows = yield* db.sql.unsafe<{ v: string }>(
					"SELECT current_setting('server_version') AS v",
				);
				expect(rows[0]!.v).not.toMatch(/pglite/i);
			}).pipe(
				Effect.scoped,
				Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ DATABASE_URL: url! }))),
			),
		30_000,
	);
});
