// A small app as `space gen` and app/entry.ts would wire it, bundled and run in workerd by miniflare.test.ts.
import { Effect, ManagedRuntime, Option, Schema, Stream } from "effect";
import {
	Api,
	App,
	Bucket,
	Bus,
	Endpoint,
	Input,
	Job,
	Lock,
	Queue,
	RateLimit,
	Schedule,
	type SpaceManifest,
} from "spacefn";
import { database, KvService as Kv } from "spacefn/internal/runtime";
import { Channel } from "spacefn/ui";

import { platform, worker } from "../../../src/cloudflare/index.ts";
import { CloudflareEnv, durableObjectSql } from "../../../src/cloudflare/runtime.ts";

const Emails = Queue.make("emails");
const Files = Bucket.make("files");
const Sync = Lock.make("sync", { key: Schema.String, ttl: "1 minute" });
const Said = Schema.TaggedStruct("Said", { text: Schema.String });
const EchoChannel = Channel.make("echo/:room", {
	messages: Said,
	access: "anyone",
	transport: "websocket",
	incoming: Schema.TaggedStruct("Say", { text: Schema.String }),
});
const News = Bus.make("news", { message: Schema.String });
const Limited = RateLimit.make("test", { limit: 2, window: "1 minute" });

class SendEmail extends Job.Class<SendEmail>("SendEmail")(
	{ to: Schema.String },
	{ queue: Emails },
	({ to }) => Kv.set("mailed", to),
) {}

interface NotesQueries {
	addNote: { params: { readonly text: string }; row: never; mode: "exec" };
	listNotes: { params: {}; row: { readonly text: string }; mode: "many" };
}

class NotesDb extends database<NotesDb, NotesQueries>()({
	name: "notes",
	migrations: [
		{ id: "0001_notes", sql: "CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT NOT NULL);" },
		{ id: "0002_index", sql: "CREATE INDEX notes_text ON notes (text);" },
	],
	queries: {
		addNote: {
			mode: "exec",
			columns: {},
			parts: [{ sql: "INSERT INTO notes (text) VALUES (?)", params: ["text"], gate: null }],
		},
		listNotes: {
			mode: "many",
			columns: { text: "string" },
			parts: [{ sql: "SELECT text FROM notes ORDER BY id", params: [], gate: null }],
		},
	},
}) {}

interface CounterQueries {
	bump: { params: {}; row: never; mode: "exec" };
	total: { params: {}; row: { readonly n: number }; mode: "one" };
}

class CounterDb extends database<CounterDb, CounterQueries>()({
	name: "counter",
	migrations: [{ id: "0001_hits", sql: "CREATE TABLE hits (id INTEGER PRIMARY KEY);" }],
	queries: {
		bump: {
			mode: "exec",
			columns: {},
			parts: [{ sql: "INSERT INTO hits DEFAULT VALUES", params: [], gate: null }],
		},
		total: {
			mode: "one",
			columns: { n: "number" },
			parts: [{ sql: "SELECT count(*) AS n FROM hits", params: [], gate: null }],
		},
	},
}) {}

/** An app Durable Object with its own SQLite database. */
export class Counter {
	readonly #runtime: ManagedRuntime.ManagedRuntime<CounterDb, unknown>;
	constructor(ctx: DurableObjectState) {
		this.#runtime = ManagedRuntime.make(CounterDb.layer(durableObjectSql(ctx.storage)));
	}
	fetch(): Promise<Response> {
		return this.#runtime.runPromise(
			Effect.gen(function* () {
				const db = yield* CounterDb;
				yield* db.bump();
				const total = yield* db.total();
				return Response.json(Option.getOrThrow(total).n);
			}),
		);
	}
}

export { SpaceBus, SpaceLock, SpaceRateLimiter } from "../../../src/cloudflare/index.ts";

const at = (path: `/${string}`) => ({ path, params: [], file: `app/routes${path}.ts` }) as const;

const manifest = {
	name: "fixture",
	routes: [
		{
			...at("/notes"),
			module: {
				default: [
					Endpoint.get({ access: "anyone" }).handle(() =>
						Effect.gen(function* () {
							return (yield* NotesDb.listNotes()).map((note) => note.text);
						}),
					),
					Endpoint.post({ access: "anyone" }).handle(() =>
						Effect.gen(function* () {
							const { text } = yield* Input.body(Schema.Struct({ text: Schema.String }));
							yield* NotesDb.addNote({ text });
							return { added: text };
						}),
					),
				],
			},
		},
		{
			...at("/storage"),
			module: {
				default: Endpoint.get({ access: "anyone" }).handle(() =>
					Effect.gen(function* () {
						const kv = yield* Kv;
						yield* kv.set("greeting", "hi", { ttl: "5 seconds" });
						const blob = yield* Files;
						yield* blob.put("files/a.txt", "hello", { contentType: "text/plain" });
						const file = Option.getOrThrow(yield* blob.get("files/a.txt"));
						return {
							kv: Option.getOrNull(yield* kv.get("greeting")),
							blob: new TextDecoder().decode(file.body),
							contentType: file.contentType,
							keys: yield* blob.list({ prefix: "files/" }),
						};
					}),
				),
			},
		},
		{
			...at("/limited"),
			module: {
				default: Endpoint.get({ access: "anyone" }).handle(() => Effect.as(Limited.hit(), "ok")),
			},
		},
		{
			...at("/lock"),
			module: {
				default: Endpoint.get({ access: "anyone" }).handle(() =>
					Effect.gen(function* () {
						const first = Option.getOrThrow(yield* Sync.acquire("a"));
						const second = Option.isSome(yield* Sync.acquire("a"));
						yield* Sync.release("a", "not-the-holder");
						const afterStranger = Option.isSome(yield* Sync.acquire("a"));
						yield* Sync.release("a", first.token);
						const afterHolder = Option.isSome(yield* Sync.acquire("a"));
						return { second, afterStranger, afterHolder };
					}),
				),
			},
		},
		{
			...at("/bus"),
			module: {
				default: Endpoint.get({ access: "anyone" }).handle(() =>
					Effect.scoped(
						Effect.gen(function* () {
							const messages = yield* News.subscribe;
							yield* News.publish("first");
							yield* News.publish("second");
							return yield* Stream.runCollect(Stream.take(messages, 2));
						}),
					),
				),
			},
		},
		{
			...at("/counter"),
			module: {
				default: Endpoint.get({ access: "anyone" }).handle(() =>
					Effect.gen(function* () {
						const { COUNTER } = (yield* CloudflareEnv) as { COUNTER: DurableObjectNamespace };
						const stub = COUNTER.get(COUNTER.idFromName("one"));
						return yield* Effect.promise(async () => (await stub.fetch("https://counter/")).json());
					}),
				),
			},
		},
		{
			...at("/email"),
			module: {
				default: [
					Endpoint.post({ access: "anyone" }).handle(() =>
						Effect.gen(function* () {
							yield* SendEmail.dispatch({ to: "ada" });
							return { queued: true };
						}),
					),
					Endpoint.get({ access: "anyone" }).handle(() =>
						Effect.gen(function* () {
							return Option.getOrNull(yield* Kv.get("mailed"));
						}),
					),
				],
			},
		},
	],
	api: [
		{
			file: "app/api.server.ts",
			shared: { EchoChannel },
			server: {
				default: Api.handle({
					"echo/:room": {
						receive: (
							message: { readonly text: string },
							{ params }: { readonly params: { readonly room: string } },
						) => EchoChannel.broadcast(params, { _tag: "Said", text: message.text }),
					},
				} as never),
			},
		},
	],
	middleware: [],
	resources: [Emails, Files],
	db: [{ name: "notes", driver: "d1", binding: "DB_NOTES", module: { default: NotesDb } }],
} as const satisfies SpaceManifest;

export default worker(
	App.entry(
		{ ...manifest, capabilities: platform },
		{
			jobs: [SendEmail],
			schedule: [Schedule.dailyAt("03:00").run(Kv.set("cron", "ran"))],
		},
	),
);
