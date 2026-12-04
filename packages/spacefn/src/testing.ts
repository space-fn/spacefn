import { ConfigProvider, Effect, Layer } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { Reactivity } from "effect/reactivity";
import type { SqlError } from "effect/sql";

import { transactional } from "./db/connection.ts";
import type { DatabaseStatics } from "./db/database.ts";
import type { MigrationError } from "./db/migrate.ts";
import { httpLayer, routerConfig } from "./http/app.ts";
import type {
	ManifestApi,
	ManifestMiddleware,
	ManifestRoute,
	ManifestUi,
	Unchecked,
} from "./manifest.ts";
import { Blob } from "./services/blob.ts";
import { Bus } from "./services/bus.ts";
import { Kv } from "./services/kv.ts";
import { Mail, MailOutbox } from "./services/mail.ts";
import { Queue, QueueInbox } from "./services/queue.ts";
import { RateLimiter } from "./services/rate-limiter.ts";
import { RPC_PATH } from "./ui/api.ts";

export { QueueInbox, type QueueInboxShape, type SentMessage } from "./services/queue.ts";
export { MailOutbox, type MailOutboxShape, type SentMail } from "./services/mail.ts";

/** Every runtime service backed by memory. Each build starts empty, so tests don't share state. */
export const memoryServices: Layer.Layer<
	Blob | Bus | Kv | Queue | QueueInbox | RateLimiter | Mail | MailOutbox
> = Layer.mergeAll(
	Blob.memory,
	Bus.memory,
	Kv.memory,
	Queue.memory,
	RateLimiter.memory,
	Mail.memory,
);

/** Env values in tests: `Effect.provide(ApiKey.layer.pipe(Layer.provide(testEnv({ API_KEY: "x" }))))`. */
export const testEnv = (values: Record<string, unknown>): Layer.Layer<never> =>
	ConfigProvider.layer(ConfigProvider.fromUnknown(values));

const ORIGIN = "http://app.test";

export interface TestApp extends AsyncDisposable {
	/** Sends a request to the app. A path is resolved against `http://app.test`. */
	readonly fetch: (input: string | Request, init?: RequestInit) => Promise<Response>;
	/**
	 * Calls a page's query or command the way the browser does, over RPC:
	 * `app.rpc(AddTodo, { title: "Ship" })`. The answer is newline-delimited JSON:
	 * the result as an `Exit`, or a stream query's chunks while it stays open.
	 */
	readonly rpc: (service: { readonly key: string }, payload?: unknown) => Promise<Response>;
	/** Releases the services; `await using` does it at the end of the block. */
	readonly dispose: () => Promise<void>;
}

/**
 * Serves the manifest's pages, routes and middleware in memory, with
 * `services` provided to them, the way a target serves the app. Pass the
 * generated manifest, or only the routes a test needs.
 *
 * ```ts
 * await using app = testApp(manifest, Layer.mergeAll(testDb(MainDb), memoryServices));
 * expect(await (await app.rpc(AddTodo, { title: "Ship" })).text()).toContain('"Success"');
 * expect(await (await app.fetch("/")).text()).toContain("Ship");
 * ```
 */
export const testApp = <A, E>(
	manifest: {
		readonly routes?: readonly Unchecked<ManifestRoute>[];
		readonly ui?: Unchecked<ManifestUi> | undefined;
		readonly api?: readonly ManifestApi[];
		readonly middleware?: readonly Unchecked<ManifestMiddleware>[];
	},
	services?: Layer.Layer<A, E>,
): TestApp => {
	const app = HttpRouter.toWebHandler(
		httpLayer(
			{
				routes: manifest.routes ?? [],
				ui: manifest.ui,
				api: manifest.api ?? [],
				middleware: manifest.middleware ?? [],
			},
			services,
		).pipe(Layer.provide(HttpServer.layerServices)),
		{ disableLogger: true, routerConfig },
	);
	const fetch: TestApp["fetch"] = (input, init) =>
		app.handler(typeof input === "string" ? new Request(new URL(input, ORIGIN), init) : input);
	return {
		fetch,
		rpc: (service, payload = {}) =>
			fetch(RPC_PATH, {
				method: "POST",
				headers: { origin: ORIGIN, "content-type": "application/ndjson" },
				body: `${JSON.stringify({ _tag: "Request", id: "1", tag: service.key, payload, headers: [] })}\n`,
			}),
		dispose: app.dispose,
		[Symbol.asyncDispose]: app.dispose,
	};
};

/** A form post, as a browser sends one: `app.fetch("/todos", form({ title: "Ship" }))`. */
export const form = (
	fields: Readonly<Record<string, string>>,
	init: Omit<RequestInit, "body"> = {},
): RequestInit => {
	const headers = new Headers(init.headers);
	headers.set("content-type", "application/x-www-form-urlencoded");
	return { method: "POST", ...init, headers, body: new URLSearchParams(fields).toString() };
};

/**
 * A fresh in-memory SQLite database for a generated database class, with every
 * migration applied. Each build starts empty.
 *
 * ```ts
 * import { MainDb } from "#space/db/main.ts";
 * it.effect("adds a todo", () => addTodo("x").pipe(Effect.provide(testDb(MainDb))));
 * ```
 *
 * Runs on Node's built-in `node:sqlite`, loaded only when the layer builds.
 */
export const testDb = <Self>(
	db: DatabaseStatics<Self>,
): Layer.Layer<Self, SqlError.SqlError | MigrationError> =>
	db.layer(
		Effect.gen(function* () {
			const { SqliteClient } = yield* Effect.promise(() => import("@effect/sql-sqlite-node"));
			const sql = yield* SqliteClient.make({ filename: ":memory:" }).pipe(
				Effect.provide(Reactivity.layer),
			);
			return transactional(sql);
		}),
	);
