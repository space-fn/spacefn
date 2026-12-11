import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { testApp } from "spacefn/testing";

import entry from "../../app/entry.ts";
import * as Todos from "./todos.ts";

// testApp boots the app's entry.ts in memory, on a fresh migrated database.
describe("todos", () => {
	it.effect("adds a todo, then lists it", () =>
		Effect.gen(function* () {
			const app = yield* testApp(entry);
			const todos = yield* app.run(
				Todos.add({ title: "Write docs" }).pipe(Effect.andThen(Todos.list)),
			);
			expect(todos).toEqual([{ id: 1, title: "Write docs", done: false }]);
		}),
	);

	it.effect("marks a todo done", () =>
		Effect.gen(function* () {
			const app = yield* testApp(entry);
			const todos = yield* app.run(
				Todos.add({ title: "Write docs" }).pipe(
					Effect.andThen(Todos.toggle({ id: 1 })),
					Effect.andThen(Todos.list),
				),
			);
			expect(todos).toEqual([{ id: 1, title: "Write docs", done: true }]);
		}),
	);

	// The page's queries run on the server, through api.server.ts.
	it.effect("renders the page at / with the greeting", () =>
		Effect.gen(function* () {
			const app = yield* testApp(entry);
			const response = yield* app.fetch("/");
			const body = yield* Effect.promise(() => response.text());
			expect(body).toContain("Hello from spacefn");
			expect(body).toContain("What needs doing?");
			expect(body).toContain("Todos · spacefn</title>");
			expect(body).toContain('href="/favicon.svg"');
		}),
	);
});
