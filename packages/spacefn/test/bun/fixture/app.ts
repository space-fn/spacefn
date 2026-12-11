// A small App as `space gen` and entry.ts would wire it, run by serve.test.ts under Node and Bun.
import { Duration, Effect, Option, Schema, Stream } from "effect";
import { HttpServerResponse } from "effect/http";
import {
	Api,
	app,
	clientAddress,
	Input,
	Job,
	Queue,
	Endpoint,
	Schedule,
	resources,
	staticFiles,
	type SpaceManifest,
} from "spacefn";
import { BusService as Bus, database, KvService as Kv } from "spacefn/internal/runtime";
import { Channel } from "spacefn/ui";

import { platform } from "../../../src/bun/index.ts";

interface NotesQueries {
	addNote: { params: { readonly text: string }; row: never; mode: "exec" };
	listNotes: { params: {}; row: { readonly text: string }; mode: "many" };
}

class NotesDb extends database<NotesDb, NotesQueries>()({
	name: "notes",
	migrations: [
		{ id: "0001_notes", sql: "CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT NOT NULL);" },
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

/** Each test server's own queue and keys, since a shared Redis outlives it. */
const tag = process.env.FIXTURE_TAG ?? "local";
const mailed = (to: string) => `mailed:${tag}:${to}`;

const Emails = Queue.make(`emails-${tag}`);

class SendEmail extends Job.Class<SendEmail>("SendEmail")(
	{ to: Schema.String },
	{ queue: Emails },
	({ to }) =>
		Effect.gen(function* () {
			if (to === "crash") return process.exit(1);
			yield* Kv.set(mailed(to), String(process.pid));
			yield* Bus.publish(mailed(to), String(process.pid));
		}),
) {}

/** What `/news` broadcasts, to every server's subscribers over Redis. */
const News = Channel.make("news/:room", {
	messages: Schema.TaggedStruct("Headline", { text: Schema.String }),
	access: () => Effect.succeed(true),
	transport: "sse",
});

/** Open `/ticks` streams, so the test sees one end when its client leaves. */
let ticking = 0;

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
			...at("/whoami"),
			module: {
				default: Endpoint.get({ access: "anyone" }).handle(() =>
					Effect.gen(function* () {
						return { pid: process.pid, ip: yield* clientAddress };
					}),
				),
			},
		},
		{
			// A request that never ends, as a live page's stream doesn't.
			...at("/hang"),
			module: { default: Endpoint.get({ access: "anyone" }).handle(() => Effect.never) },
		},
		{
			// A response that streams until the client leaves, as a live page's does.
			...at("/ticks"),
			module: {
				default: [
					Endpoint.get({ access: "anyone" }).handle(() =>
						Effect.sync(() => {
							ticking++;
							return HttpServerResponse.stream(
								Stream.tick("50 millis").pipe(
									Stream.map(() => "tick\n"),
									Stream.encodeText,
									Stream.ensuring(Effect.sync(() => ticking--)),
								),
								{ contentType: "text/plain" },
							);
						}),
					),
				],
			},
		},
		{
			...at("/ticking"),
			module: {
				default: Endpoint.get({ access: "anyone" }).handle(() => Effect.sync(() => ({ ticking }))),
			},
		},
		{
			...at("/mail"),
			module: {
				default: [
					Endpoint.post({ access: "anyone" }).handle(() =>
						Effect.gen(function* () {
							const { to } = yield* Input.body(Schema.Struct({ to: Schema.String }));
							yield* SendEmail.dispatch({ to });
							return { queued: to };
						}),
					),
					// Who handled the mail to `to`, waiting for the notice when it isn't done yet.
					Endpoint.get({ access: "anyone" }).handle(() =>
						Effect.scoped(
							Effect.gen(function* () {
								const { to } = yield* Input.query(Schema.Struct({ to: Schema.String }));
								const notices = yield* Bus.subscribe(mailed(to));
								const done = yield* Kv.get(mailed(to));
								if (Option.isSome(done)) return { pid: Number(done.value) };
								const notice = yield* Stream.runHead(notices).pipe(
									Effect.timeoutOption(Duration.seconds(10)),
									Effect.map(Option.flatten),
								);
								return { pid: Option.match(notice, { onNone: () => null, onSome: Number }) };
							}),
						),
					),
				],
			},
		},
		{
			...at("/news"),
			module: {
				default: Endpoint.post({ access: "anyone" }).handle(() =>
					Effect.gen(function* () {
						const { room, text } = yield* Input.body(
							Schema.Struct({ room: Schema.String, text: Schema.String }),
						);
						yield* News.broadcast({ room }, { _tag: "Headline", text });
						return { sent: text };
					}),
				),
			},
		},
	],
	api: [
		{
			file: "app/api.server.ts",
			shared: { News },
			server: { default: Api.handle({} as never) },
		},
	],
	middleware: [],
	resources: [Emails],
	db: [{ name: "notes", driver: "libsql", binding: "DB_NOTES", module: { default: NotesDb } }],
} as const satisfies SpaceManifest;

// As the scaffolded entry.ts has it, without telemetry.
export default app(manifest, {
	services: [platform(manifest), resources(manifest)],
	jobs: [SendEmail],
	schedule: [
		Schedule.everyMinute().run(
			Effect.gen(function* () {
				yield* Kv.set("cron", String(process.pid));
			}),
		),
	],
	before: [staticFiles()],
	bun: { drainTimeout: "1 second" },
});
