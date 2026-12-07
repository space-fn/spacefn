import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { testApp } from "spacefn/testing";

import { Api } from "#infra/app.ts";

import * as Notes from "./notes.ts";

// testApp boots the Api App's entry.ts in memory: Postgres is pglite, migrated afresh for each
// test, and Kv and the uploads bucket are in memory. Nothing reaches AWS.
describe("notes", () => {
	it.effect("adds a note, then lists it from the database and then the cache", () =>
		Effect.gen(function* () {
			const app = yield* testApp(Api);
			const notes = yield* app.run(
				Effect.gen(function* () {
					yield* Notes.add({ title: "Ship phase 8" });
					yield* Notes.list;
					return yield* Notes.list;
				}),
			);
			expect(notes).toEqual([{ id: 1, title: "Ship phase 8", pinned: false }]);
		}),
	);

	it.effect("keeps an attachment in the uploads bucket", () =>
		Effect.gen(function* () {
			const app = yield* testApp(Api);
			const text = yield* app.run(
				Notes.attach(1, "hello").pipe(Effect.andThen(Notes.attachment(1))),
			);
			expect(text).toBe("hello");
		}),
	);

	it.effect("answers GET /notes", () =>
		Effect.gen(function* () {
			const app = yield* testApp(Api);
			yield* app.run(Notes.add({ title: "From the API" }));
			const response = yield* app.fetch("/notes");
			expect(yield* Effect.promise(() => response.json())).toEqual([
				{ id: 1, title: "From the API", pinned: false },
			]);
		}),
	);
});
