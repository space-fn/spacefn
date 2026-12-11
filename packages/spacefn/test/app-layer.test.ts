import { SqliteClient } from "@effect/sql-sqlite-node";
import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Context, Effect, Layer } from "effect";
import { HttpClient } from "effect/http";
import { Reactivity } from "effect/reactivity";

import { databases, DbConnector } from "../src/app-layer.ts";
import { appServices } from "../src/app.ts";
import { App } from "../src/apps.ts";
import { transactional } from "../src/db/connection.ts";
import { database } from "../src/db/database.ts";
import { Env } from "../src/env.ts";
import type { SpaceManifest } from "../src/manifest.ts";
import { Kv } from "../src/services/kv.ts";

class MainDb extends database<MainDb, {}>()({
	name: "main",
	migrations: [{ id: "0001_init", sql: "CREATE TABLE notes (id INTEGER PRIMARY KEY)" }],
	queries: {},
}) {}

const Greeting = Env.string("GREETING");

class Greeter extends Context.Service<
	Greeter,
	{ readonly greet: Effect.Effect<string, unknown> }
>()("test/Greeter") {}

// The app's own layer, using the env, a database and a platform service.
const Layers = Layer.effect(
	Greeter,
	Effect.gen(function* () {
		const greeting = yield* Greeting;
		const kv = yield* Kv;
		yield* MainDb;
		return { greet: Effect.as(kv.set("seen", "1"), greeting) };
	}),
);

const sqlite = Effect.gen(function* () {
	const sql = yield* SqliteClient.make({ filename: ":memory:" }).pipe(
		Effect.provide(Reactivity.layer),
	);
	return transactional(sql);
});

const db = {
	name: "main",
	driver: "libsql",
	binding: "DB_MAIN",
	module: { default: MainDb },
} as const;

const manifest = { name: "app", routes: [], middleware: [], resources: [] };

/**
 * The services of an entry over a platform that connects with `connect` and
 * reads `env`, for a manifest whose `uses` lists `resources`.
 */
const servicesOf = (
	connect: (typeof DbConnector)["Service"],
	options: {
		readonly env?: Record<string, string>;
		readonly resources?: SpaceManifest["resources"];
	} = {},
	services: readonly Layer.Any[] = [],
) =>
	appServices(
		App.entry(
			{
				...manifest,
				resources: options.resources ?? [],
				db: [db],
				capabilities: () =>
					Layer.mergeAll(
						Kv.memory,
						Layer.succeed(DbConnector, connect),
						Layer.succeed(
							HttpClient.HttpClient,
							HttpClient.make(() => Effect.die("offline")),
						),
						ConfigProvider.layer(ConfigProvider.fromUnknown(options.env ?? {})),
					),
			},
			{ services },
		),
	) as Layer.Layer<any, any>;

describe("the entry's services", () => {
	it.effect("builds the Resources and the app's own layer over the platform", () =>
		Effect.gen(function* () {
			const services = servicesOf(
				() => sqlite,
				{ env: { GREETING: "hi" }, resources: [Greeting] },
				[Layers],
			);
			const greeting = yield* Effect.gen(function* () {
				return yield* (yield* Greeter).greet;
			}).pipe(Effect.provide(services));
			expect(greeting).toBe("hi");
		}),
	);

	it.effect("leaves out databases the target doesn't connect", () =>
		Effect.gen(function* () {
			const services = servicesOf(() => undefined);
			const context = yield* Layer.build(services);
			expect(Context.getOption(context, MainDb)._tag).toBe("None");
		}).pipe(Effect.scoped),
	);

	it.effect("names what failed to start", () =>
		Effect.gen(function* () {
			const broken = servicesOf(() => Effect.die(new Error("no binding DB_MAIN")));
			const error = yield* Effect.flip(Layer.build(broken));
			expect(error.code).toBe("DB_START");
			expect(error.message).toContain("no binding DB_MAIN");

			const stale = databases({ db: [{ ...db, module: { default: {} } }] }).pipe(
				Layer.provide(Layer.succeed(DbConnector, () => undefined)),
			);
			expect((yield* Effect.flip(Layer.build(stale))).code).toBe("DB_EXPORT");

			const missingEnv = servicesOf(() => undefined, { resources: [Greeting] });
			expect((yield* Effect.flip(Layer.build(missingEnv))).code).toBe("ENV_INVALID");
		}).pipe(Effect.scoped),
	);
});
