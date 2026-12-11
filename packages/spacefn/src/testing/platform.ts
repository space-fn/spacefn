/**
 * The memory Platform: what `spacefn/platform` is in Vitest, so an App's
 * `entry.ts` runs in tests unchanged. Its Capabilities keep their state in
 * memory and its databases are fresh in-memory SQLite (pglite for Postgres
 * ones), so every build starts empty.
 */
import { Effect, Layer, type Scope } from "effect";
import { Reactivity } from "effect/reactivity";

import { DbConnector } from "../app-layer.ts";
import { transactional, type DbConnection } from "../db/connection.ts";
import { applyMigrations, type MigrationScript } from "../db/migrate.ts";
import { pglite } from "../db/pglite.ts";
import { dialectOf } from "../db/resource.ts";
import type { ManifestDb, SpaceManifest, Unchecked } from "../manifest.ts";
import { Blob } from "../services/blob.ts";
import { Bucket } from "../services/bucket.ts";
import { Bus } from "../services/bus.ts";
import { testClientLayer } from "../services/http.ts";
import { Images } from "../services/images.ts";
import { Kv } from "../services/kv.ts";
import { Lock } from "../services/lock.ts";
import { MailDriver } from "../services/mail/index.ts";
import { Queue } from "../services/queue.ts";
import { RateLimitStore } from "../services/rate-limit.ts";

/** Kv, Blob, Bucket, Queue, Bus, RateLimitStore, Lock and Mail, in memory. */
export const memoryCapabilities = Layer.mergeAll(
	Blob.memory,
	Bucket.memory,
	Bus.memory,
	Kv.memory,
	Queue.memory,
	RateLimitStore.memory,
	Lock.memory,
	MailDriver.memory,
	Images.unchanged,
);

/**
 * A fresh in-memory SQLite database with `migrations` applied, whatever the
 * database's `migrateOn`: a test starts on the schema the migrations leave.
 * Runs on Node's built-in `node:sqlite`, loaded only when it opens.
 */
export const memoryDatabase = (
	migrations: readonly MigrationScript[] = [],
): Effect.Effect<DbConnection, unknown, Scope.Scope> =>
	Effect.gen(function* () {
		const { SqliteClient } = yield* Effect.promise(() => import("@effect/sql-sqlite-node"));
		const sql = yield* SqliteClient.make({ filename: ":memory:" }).pipe(
			Effect.provide(Reactivity.layer),
		);
		const connection = transactional(sql);
		yield* applyMigrations(connection, migrations);
		return connection;
	});

/**
 * A fresh in-memory Postgres (pglite, `@effect/sql-pglite`) with `migrations`
 * applied: a Postgres database's tests run on Postgres, not SQLite.
 */
export const memoryPostgres = (
	migrations: readonly MigrationScript[] = [],
): Effect.Effect<DbConnection, unknown, Scope.Scope> =>
	Effect.gen(function* () {
		const connection = yield* pglite();
		yield* applyMigrations(connection, migrations);
		return connection;
	});

/** Durable Object databases live in their objects, as on Cloudflare; the rest are fresh. */
const connect = (db: Unchecked<ManifestDb>) => {
	if (db.driver === "durable-object") return undefined;
	const migrations = (
		db.module as { default?: { definition?: { migrations?: readonly MigrationScript[] } } }
	).default?.definition?.migrations;
	return dialectOf(db.driver) === "postgres"
		? memoryPostgres(migrations)
		: memoryDatabase(migrations);
};

/** The memory Platform's Capabilities, for the entry's `services`: `platform(manifest)` in tests. */
export const platform = (_manifest: Pick<SpaceManifest, "resources">) =>
	Layer.mergeAll(memoryCapabilities, testClientLayer, Layer.succeed(DbConnector, connect));
