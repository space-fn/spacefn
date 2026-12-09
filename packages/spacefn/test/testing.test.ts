import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Cause, Clock, Context, Effect, Exit, Layer, Option, Schema } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { resources } from "../src/app-layer.ts";
import { app } from "../src/app.ts";
import { App } from "../src/apps.ts";
import { database } from "../src/db/database.ts";
import { Api } from "../src/http/api.ts";
import { Endpoint } from "../src/http/route.ts";
import { Env, Event, Job, Mail, Mailable, Queue, type SpaceManifest } from "../src/index.ts";
import { type ExitOf, memoryPlatform, testApp } from "../src/testing/index.ts";
import { Command, FieldErrors, Query } from "../src/ui/define.ts";

class NotesDb extends database<
	NotesDb,
	{
		addNote: { params: { readonly body: string }; row: never; mode: "exec" };
		countNotes: { params: Record<string, never>; row: { readonly n: number }; mode: "one" };
	}
>()({
	name: "notes",
	// Tests get their databases migrated whatever migrateOn says.
	migrateOn: "call",
	migrations: [{ id: "0001_notes", sql: "CREATE TABLE notes (body TEXT NOT NULL);" }],
	queries: {
		addNote: {
			mode: "exec",
			columns: {},
			parts: [{ sql: "INSERT INTO notes (body) VALUES (?)", params: ["body"], gate: null }],
		},
		countNotes: {
			mode: "one",
			columns: { n: "number" },
			parts: [{ sql: "SELECT count(*) AS n FROM notes", params: [], gate: null }],
		},
	},
}) {}

const From = Env.string("FROM");
const Emails = Queue.make("emails");

const count = Effect.gen(function* () {
	const db = yield* NotesDb;
	return Option.getOrElse(
		Option.map(yield* db.countNotes(), (row) => row.n),
		() => 0,
	);
});

class NoteMail extends Mailable.Class<NoteMail>("NoteMail")(
	{ body: Schema.String },
	{ subject: (mail) => `New note: ${mail.body}`, view: (h, mail) => h.p(mail.body) },
) {}

class NoteAdded extends Event.Class<NoteAdded>("NoteAdded")({ body: Schema.String }) {}

class Notify extends Job.Class<Notify>("Notify")(
	{ body: Schema.String },
	{ queue: Emails, tries: 1 },
	({ body }) =>
		Effect.gen(function* () {
			const from = yield* From;
			yield* Mail.send(new NoteMail({ body }), { to: from });
		}),
) {}

const addNote = (body: string) =>
	Effect.gen(function* () {
		const db = yield* NotesDb;
		yield* db.addNote({ body });
		yield* NoteAdded.dispatch({ body });
		return yield* count;
	});

const CountNotes = Query.make("CountNotes", {
	success: Schema.Number,
	access: "anyone",
	staleTime: "1 second",
});

const AddNote = Command.make("AddNote", {
	payload: { body: Schema.NonEmptyString },
	success: Schema.Number,
	access: "authenticated",
});

const TagNote = Command.make("TagNote", {
	payload: { body: Schema.String, tag: Schema.optional(Schema.String) },
	success: Schema.String,
	access: "anyone",
});

const shared = { CountNotes, AddNote, TagNote };
const server = Api.handle({
	CountNotes: () => count,
	AddNote: ({ body }: { readonly body: string }) => addNote(body),
	TagNote: ({ body, tag }: { readonly body: string; readonly tag?: string | undefined }) =>
		Effect.succeed(`${body}:${tag ?? "none"}`),
});

const manifest: SpaceManifest = {
	name: "notes",
	routes: [
		{
			path: "/notes",
			params: [],
			file: "app/routes/notes.ts",
			module: {
				default: Endpoint.post({ access: "anyone" }).handle(() =>
					Effect.map(addNote("from a route"), (n) => ({ n })),
				),
			},
		},
	],
	api: [{ file: "app/api.server.ts", shared, server: { default: server } }],
	middleware: [],
	resources: [From, Emails],
	db: [{ name: "notes", driver: "libsql", binding: "DB_NOTES", module: { default: NotesDb } }],
};

const entry = app(manifest, {
	services: [memoryPlatform(manifest), resources(manifest)],
	jobs: [Notify],
	listen: [NoteAdded.listen([Notify])],
});

const env = { FROM: "notes@app.test" };

describe("testApp", () => {
	it("types a live Query's call as its first result", () => {
		const Live = Query.make("LiveCount", {
			success: Schema.Number,
			errors: [FieldErrors],
			access: "anyone",
			refreshOn: [NoteAdded],
		});
		expectTypeOf<ExitOf<typeof Live>>().toEqualTypeOf<Exit.Exit<number, FieldErrors>>();
	});

	it.effect("serves the entry's routes on a migrated database", () =>
		Effect.gen(function* () {
			const app = yield* testApp(entry, { env });
			yield* app.fetch("/notes", { method: "POST" });
			const second = yield* app.fetch("/notes", { method: "POST" });
			expect(yield* Effect.promise(() => second.json())).toEqual({ n: 2 });
		}),
	);

	it.effect("pings the App's database on GET /up?deep", () =>
		Effect.gen(function* () {
			const app = yield* testApp(entry, { env });
			const response = yield* app.fetch("/up?deep");
			expect(response.status).toBe(200);
			expect(yield* Effect.promise(() => response.json())).toEqual({ status: "up" });
		}),
	);

	it.effect("gives each App its own database", () =>
		Effect.gen(function* () {
			const first = yield* testApp(entry, { env });
			yield* first.fetch("/notes", { method: "POST" });
			const second = yield* testApp(entry, { env });
			expect(yield* second.run(count)).toBe(0);
			expect(yield* first.run(count)).toBe(1);
		}),
	);

	it.effect("calls Queries and Commands over RPC and gives how they ended", () =>
		Effect.gen(function* () {
			const app = yield* testApp(entry, { env });
			const anonymous = yield* app.rpc(AddNote, { body: "hi" });
			// Access refused over RPC is a defect, as the page sees it.
			expect(Exit.isFailure(anonymous) && Cause.hasDies(anonymous.cause)).toBe(true);

			const ada = app.actingAs({ name: "Ada" });
			expect(yield* ada.rpc(AddNote, { body: "hi" })).toEqual(Exit.succeed(1));
			expect(yield* app.rpc(CountNotes)).toEqual(Exit.succeed(1));

			const empty = yield* ada.rpc(AddNote, { body: "" });
			expect(Exit.isFailure(empty) && Cause.squash(empty.cause)).toBeInstanceOf(FieldErrors);
		}),
	);

	it.effect("leaves an optional Command field given as undefined out of the payload", () =>
		Effect.gen(function* () {
			const app = yield* testApp(entry, { env });
			expect(yield* app.rpc(TagNote, { body: "hi", tag: undefined })).toEqual(
				Exit.succeed("hi:none"),
			);
			expect(yield* app.rpc(TagNote, { body: "hi", tag: "x" })).toEqual(Exit.succeed("hi:x"));
		}),
	);

	it.effect("records Events and runs Jobs inline, recording their mail", () =>
		Effect.gen(function* () {
			const app = yield* testApp(entry, { env });
			yield* app.fetch("/notes", { method: "POST" });
			expect(app.events.dispatched(NoteAdded).map((event) => event.body)).toEqual(["from a route"]);
			expect(app.jobs.dispatched(Notify)).toEqual([
				{ job: "Notify", payload: { body: "from a route" }, outcome: "done" },
			]);
			const [mail, ...rest] = app.mail.sent(NoteMail);
			expect(rest).toEqual([]);
			expect(mail).toMatchObject({ to: ["notes@app.test"], subject: "New note: from a route" });
		}),
	);

	it.effect("only records Jobs with jobs: record", () =>
		Effect.gen(function* () {
			const app = yield* testApp(entry, { env, jobs: "record" });
			yield* app.fetch("/notes", { method: "POST" });
			expect(app.jobs.dispatched().map((sent) => sent.outcome)).toEqual([undefined]);
			expect(app.mail.sent()).toEqual([]);
		}),
	);

	it.effect("runs Effects with the App's services", () =>
		Effect.gen(function* () {
			const app = yield* testApp(entry, { env });
			expect(yield* app.run(addNote("by hand"))).toBe(1);
			expect(app.events.dispatched()).toHaveLength(1);
		}),
	);

	it.effect("answers requests on the test's clock, as run does", () =>
		Effect.gen(function* () {
			const now = Endpoint.get({ access: "anyone" }).handle(() =>
				Effect.map(Clock.currentTimeMillis, (millis) => HttpServerResponse.text(String(millis))),
			);
			const clocked = app(
				{
					...manifest,
					api: [],
					resources: [],
					db: [],
					routes: [
						{ path: "/now", params: [], file: "app/routes/now.ts", module: { default: now } },
					],
				},
				{ services: [] },
			);
			const served = yield* testApp(clocked);
			yield* TestClock.adjust("1 minute");
			expect(yield* served.run(Clock.currentTimeMillis)).toBe(60_000);
			const response = yield* served.fetch("/now");
			expect(yield* Effect.promise(() => response.text())).toBe("60000");
		}),
	);

	it.effect("puts the services given over the entry's", () =>
		Effect.gen(function* () {
			class Greeting extends Context.Service<Greeting, string>()("test/Greeting") {}
			const app = yield* testApp(app_({ services: [Layer.succeed(Greeting, "hello")] }), {
				services: Layer.succeed(Greeting, "hi"),
			});
			expect(yield* app.run(Effect.service(Greeting))).toBe("hi");
		}),
	);

	it.effect("reads only the env it is given", () =>
		Effect.gen(function* () {
			const exit = yield* Effect.exit(testApp(entry));
			expect(Exit.isFailure(exit)).toBe(true);
		}),
	);

	it.effect("keeps the cookies responses set, as a browser does", () =>
		Effect.gen(function* () {
			const route = (
				path: `/${string}`,
				handle: Effect.Effect<HttpServerResponse.HttpServerResponse, never, any>,
			) => ({
				path,
				params: [],
				file: `app/routes${path}.ts`,
				module: { default: Endpoint.post({ access: "anyone" }).handle(() => handle) },
			});
			const reply = HttpServerResponse.text("ok");
			const cookies = app(
				{
					...manifest,
					api: [],
					resources: [],
					db: [],
					routes: [
						route(
							"/in",
							Effect.succeed(HttpServerResponse.setCookieUnsafe(reply, "session", "s1")),
						),
						route("/out", Effect.succeed(HttpServerResponse.expireCookieUnsafe(reply, "session"))),
						route(
							"/who",
							Effect.map(Effect.service(HttpServerRequest.HttpServerRequest), (request) =>
								HttpServerResponse.text(request.headers.cookie ?? "none"),
							),
						),
					],
				},
				{ services: [] },
			);
			const browser = yield* testApp(cookies);
			const who = Effect.flatMap(browser.fetch("/who", { method: "POST" }), (response) =>
				Effect.promise(() => response.text()),
			);
			expect(yield* who).toBe("none");
			yield* browser.fetch("/in", { method: "POST" });
			expect(yield* who).toBe("session=s1");
			yield* browser.fetch("/out", { method: "POST" });
			expect(yield* who).toBe("none");
		}),
	);

	it.effect("finds an App's entry through the spacefn Vite plugin", () =>
		Effect.gen(function* () {
			// spacefn's own tests run without the plugin, so no App has an entry.
			const exit = yield* Effect.exit(testApp(App.make("web", { uses: [] })));
			expect(Exit.isFailure(exit) && String(Cause.squash(exit.cause))).toContain(
				'No entry.ts for the App "web"',
			);
		}),
	);
});

const app_ = (options: Parameters<typeof app>[1]) =>
	app({ ...manifest, routes: [], api: [], resources: [], db: [] }, options);
