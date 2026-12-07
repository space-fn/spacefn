import { describe, expect, it } from "@effect/vitest";
import { Context, Effect, Layer, Ref, Schema, Stream } from "effect";

import { Api, firstOf, type HandlerOf } from "../src/http/api.ts";
import * as Event from "../src/jobs/event.ts";
import { Bus } from "../src/services/bus.ts";
import { Command, Query } from "../src/ui/define.ts";
import { serve } from "./serve.ts";

class TodoAdded extends Event.Class<TodoAdded>("TodoAdded")({ title: Schema.String }) {}

let allowed = true;

// The shared api.ts.
const CountTodos = Query.make("CountTodos", {
	success: Schema.Number,
	access: () => Effect.sync(() => allowed),
	refreshOn: [TodoAdded],
});
const AddTodo = Command.make("AddTodo", {
	payload: { title: Schema.String },
	access: "anyone",
});

class Store extends Context.Service<Store, Ref.Ref<readonly string[]>>()("test/LiveStore") {}

// The api.server.ts: a live Query's handler is an Effect like any other.
const count: HandlerOf<typeof CountTodos> = () =>
	Effect.map(Effect.flatMap(Store, Ref.get), (todos) => todos.length);
const server = Api.handle({
	CountTodos: count,
	AddTodo: ({ title }: { readonly title: string }) =>
		Effect.gen(function* () {
			yield* Ref.update(yield* Store, (todos) => [...todos, title]);
			yield* TodoAdded.dispatch({ title });
		}),
} as never);

const api = [
	{ file: "app/api.server.ts", shared: { CountTodos, AddTodo }, server: { default: server } },
];
const services = Layer.mergeAll(Layer.effect(Store, Ref.make<readonly string[]>([])), Bus.memory);

/** Opens a streaming RPC call and reads its messages one at a time. */
const open = async (app: ReturnType<typeof serve>, key: string) => {
	const response = await app.rpc({ key }, {});
	const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
	let buffer = "";
	return async (): Promise<{ _tag: string; values?: unknown[]; exit?: unknown }> => {
		while (!buffer.includes("\n")) {
			const { value, done } = await reader.read();
			if (done) throw new Error("stream ended");
			buffer += value;
		}
		const line = buffer.slice(0, buffer.indexOf("\n"));
		buffer = buffer.slice(buffer.indexOf("\n") + 1);
		return JSON.parse(line);
	};
};

describe("refreshOn", () => {
	it("declares a streaming RPC whose Events are Bus topics", () => {
		expect(
			(CountTodos as unknown as Record<string, { refreshOn?: unknown }>)["~spacefn/Api"]!.refreshOn,
		).toEqual(["event:TodoAdded"]);
	});

	it("runs a live Query again on its Event, and checks access each time", async () => {
		allowed = true;
		await using app = serve({ api }, services);
		const next = await open(app, "CountTodos");
		expect(await next()).toMatchObject({ _tag: "Chunk", values: [0] });

		await app.rpc(AddTodo, { title: "Ship" });
		expect(await next()).toMatchObject({ _tag: "Chunk", values: [1] });

		// Refused since: the next run is a 403, a defect over RPC, and the stream ends.
		allowed = false;
		await app.rpc(AddTodo, { title: "Again" });
		expect(JSON.stringify(await next())).toMatch(/"_tag":"Defect".*Forbidden/);
	});

	it.effect("gives a live Query's first result where one is wanted", () =>
		Effect.gen(function* () {
			expect(yield* firstOf(Stream.make(1, 2))).toBe(1);
			expect(yield* firstOf(Effect.succeed(3))).toBe(3);
		}),
	);
});
