import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { scanApp } from "../src/codegen/scan-app.ts";
import { migration } from "./migration-fixture.ts";

let root: string;
beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "spacefn-scan-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const write = (files: Record<string, string>) =>
	Effect.promise(async () => {
		for (const [file, body] of Object.entries(files)) {
			await mkdir(dirname(join(root, file)), { recursive: true });
			await writeFile(join(root, file), body);
		}
	});

describe("scanApp", () => {
	it.effect("gives empty listings for an empty app", () =>
		Effect.gen(function* () {
			expect(yield* scanApp(root)).toEqual({
				entry: false,
				head: false,
				routes: [],
				routeSources: {},
				lang: {},
				codeFiles: [],
				channelFiles: [],
				queuedFiles: [],
				eventTags: [],
				durableObjects: [],
				workflows: [],
				assets: [],
				public: [],
				rootPublic: false,
				db: [],
				gitignore: undefined,
			});
		}),
	);

	it.effect("lists the files that declare a Mailable or Notification naming a queue", () =>
		Effect.gen(function* () {
			yield* write({
				"modules/shops/mail.ts": 'Mailable.Class<A>("A")({}, { queue: Emails })',
				"modules/shops/notifications.ts": 'Notification.Class<B>("B")({}, { recipient: User })',
				"modules/shops/mail.test.ts": 'Mailable.Class<C>("C")({}, { queue: Emails })',
			});
			expect((yield* scanApp(root, "app", ["modules"])).queuedFiles).toEqual([
				"modules/shops/mail.ts",
			]);
		}),
	);

	it.effect("lists the tags of the Events the code declares, not the tests", () =>
		Effect.gen(function* () {
			yield* write({
				"modules/issues/events.ts":
					'class B extends Event.Class<B>("IssueChanged")({}) {}\nclass A extends Event.Class<A>(\n\t"CommentAdded",\n)({}) {}',
				"lib/again.ts": "Event.Class<C>('IssueChanged')({})",
				"modules/issues/events.test.ts": 'Event.Class<D>("TestOnly")({})',
			});
			expect((yield* scanApp(root, "app", ["modules", "lib"])).eventTags).toEqual([
				"CommentAdded",
				"IssueChanged",
			]);
		}),
	);

	it.effect("lists routes recursively and flat folders one level deep, sorted", () =>
		Effect.gen(function* () {
			yield* write({
				"app/routes/index.ts": "",
				"app/routes/users/[id].ts": "",
				"app/routes/users/_shared/x.ts": "",
				"app/routes/_middleware.ts": "",
				"app/durable-objects/chat-room.ts": "",
				"app/assets/main.ts": "",
				"app/assets/style.css": "",
				"app/public/favicon.ico": "",
				"app/public/images/logo.svg": "",
				"app/lang/en/common.json": '{"hi":"Hi"}',
				".gitignore": ".space\n",
			});
			const tree = yield* scanApp(root);
			expect(tree.entry).toBe(false);
			expect(tree.routes).toEqual([
				"_middleware.ts",
				"index.ts",
				"users/_shared/x.ts",
				"users/[id].ts",
			]);
			expect(tree.durableObjects).toEqual(["chat-room.ts"]);
			expect(tree.assets).toEqual(["main.ts", "style.css"]);
			expect(tree.public).toEqual(["favicon.ico", "images/logo.svg"]);
			expect(tree.lang).toEqual({ "en/common.json": '{"hi":"Hi"}' });
			expect(tree.gitignore).toBe(".space\n");
		}),
	);

	it.effect("reads each database's migrations and checked queries", () =>
		Effect.gen(function* () {
			yield* write({
				"database/main/migrations/2026_01_01_000000_todos.ts": migration(
					'schema.create("todos", (t) => { t.id(); t.string("title"); t.boolean("done"); });',
				),
				"database/main/queries/list-todos.sql": "SELECT id, title, done FROM todos;",
				"database/_draft/migrations/2026_01_01_000000_x.ts": "nope",
			});
			const [main, ...rest] = (yield* scanApp(root)).db;
			expect(rest).toEqual([]);
			expect(main?.name).toBe("main");
			expect(main?.migrations.map((m) => m.id)).toEqual(["2026_01_01_000000_todos"]);
			expect(Object.keys(main?.snapshot.tables ?? {})).toEqual(["todos"]);
			expect(main?.queries.map((q) => [q.name, q.columns.map((c) => c.type)])).toEqual([
				["listTodos", ["number", "string", "boolean"]],
			]);
		}),
	);

	it.effect("reports a bad query with its code and path under database/", () =>
		Effect.gen(function* () {
			yield* write({
				"database/main/migrations/2026_01_01_000000_todos.ts": migration(
					'schema.create("todos", (t) => { t.id(); });',
				),
				"database/main/queries/bad.sql": "-- :one\nSELECT nope FROM todos;",
			});
			const error = yield* Effect.flip(scanApp(root));
			expect(error.file).toBe("database/main/queries/bad.sql");
			expect(error.code).toMatch(/^QUERY_/);
		}),
	);
	it.effect("names the migration that alters a missing table", () =>
		Effect.gen(function* () {
			yield* write({
				"database/main/migrations/2026_01_01_000000_todos.ts": migration(
					'schema.table("todos", (t) => { t.text("note").nullable(); });',
				),
			});
			const error = yield* Effect.flip(scanApp(root));
			expect(error.code).toBe("MIGRATION_SCHEMA");
			expect(error.file).toBe("database/main/migrations/2026_01_01_000000_todos.ts");
		}),
	);

	it.effect("lists the api.ts files beside an api.server.ts that declare a Channel", () =>
		Effect.gen(function* () {
			yield* write({
				"modules/orders/api.ts": 'export const C = Channel.make("orders/:id", {});',
				"modules/orders/api.server.ts": "",
				"modules/shop/api.ts": 'export const Q = Query.make("Q", {});',
				"modules/shop/api.server.ts": "",
				"modules/lone/api.ts": 'export const C = Channel.make("x", {});',
			});
			expect((yield* scanApp(root, "app", ["modules"])).channelFiles).toEqual([
				"modules/orders/api.ts",
			]);
		}),
	);
});
