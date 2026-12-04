import { Effect, Layer, Stream } from "effect";
import { memoryServices, testApp, testDb, testEnv } from "spacefn/testing";
import { describe, expect, it } from "vitest";

import { Greeting } from "#infra/env.ts";
import MainDb from "#space/db/main.ts";
import { manifest } from "#space/manifest.ts";

import * as Todos from "./todos.ts";

/** A fresh database, memory services and the env's defaults. */
const services = Layer.mergeAll(
	testDb(MainDb),
	memoryServices,
	Greeting.layer.pipe(Layer.provide(testEnv({}))),
);

const run = <A, E>(effect: Effect.Effect<A, E, Layer.Success<typeof services>>) =>
	Effect.runPromise(Effect.provide(effect, services));

describe("todos", () => {
	it("adds a todo, then lists it", async () => {
		const todos = await run(Todos.add({ title: "Write docs" }).pipe(Effect.andThen(Todos.list)));
		expect(todos).toEqual([{ id: 1, title: "Write docs", done: false }]);
	});

	it("marks a todo done", async () => {
		const todos = await run(
			Todos.add({ title: "Write docs" }).pipe(
				Effect.andThen(Todos.toggle({ id: 1 })),
				Effect.andThen(Todos.list),
			),
		);
		expect(todos).toEqual([{ id: 1, title: "Write docs", done: true }]);
	});

	it("sends the todos again after each change", async () => {
		const seen = await run(
			Todos.live.pipe(
				Stream.tap((todos) =>
					todos.length === 0 ? Todos.add({ title: "Write docs" }) : Effect.void,
				),
				Stream.take(2),
				Stream.runCollect,
			),
		);
		expect(seen.map((todos) => todos.length)).toEqual([0, 1]);
	});

	// The page's queries run on the server, through api.server.ts.
	it("renders the page at / with the greeting", async () => {
		await using page = testApp(manifest, services);
		const body = await (await page.fetch("/")).text();
		expect(body).toContain("Hello from spacefn");
		expect(body).toContain("What needs doing?");
		expect(body).toContain("Todos · spacefn</title>");
		expect(body).toContain('href="/favicon.svg"');
	});
});
