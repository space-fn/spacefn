import { describe, expect, it } from "@effect/vitest";
import { Context, Effect, Layer, Ref, Schema, Stream } from "effect";

import { Api, firstOf, type HandlerOf } from "../src/http/api.ts";
import { topic } from "../src/jobs/event-topic.ts";
import * as Event from "../src/jobs/event.ts";
import { Bus, liveTopic } from "../src/services/bus.ts";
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
const open = async (app: ReturnType<typeof serve>, key: string, payload: unknown = {}) => {
	const response = await app.rpc({ key }, payload);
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

	it("watches the topics a per-caller refreshOn picks", async () => {
		const room = (name: string) => liveTopic(`room:${name}`);
		const RoomTick = Query.make("RoomTick", {
			payload: { room: Schema.String },
			success: Schema.Number,
			access: "anyone",
			refreshOn: ({ payload }) => [room(payload.room)],
		});
		const Poke = Command.make("Poke", { payload: { room: Schema.String }, access: "anyone" });
		let ticks = 0;
		const rooms = Api.handle({
			RoomTick: () => Effect.sync(() => ticks++),
			Poke: ({ room: name }: { readonly room: string }) =>
				Effect.orDie(Bus.publish(`room:${name}`, "poke")),
		} as never);
		await using app = serve(
			{
				api: [
					{ file: "app/api.server.ts", shared: { RoomTick, Poke }, server: { default: rooms } },
				],
			},
			Bus.memory,
		);
		expect(
			(RoomTick as unknown as Record<string, { refreshOn?: unknown }>)["~spacefn/Api"]!.refreshOn,
		).toBeTypeOf("function");
		const next = await open(app, "RoomTick", { room: "a" });
		expect(await next()).toMatchObject({ _tag: "Chunk", values: [0] });

		// Another room's topic doesn't rerun it; its own does.
		await app.rpc(Poke, { room: "b" });
		await app.rpc(Poke, { room: "a" });
		expect(await next()).toMatchObject({ _tag: "Chunk", values: [1] });
	});

	it("watches one value of a scoped Event's topic field", async () => {
		class IssuesChanged extends Event.Class<IssuesChanged>("IssuesChanged")(
			{ workspace: Schema.String, issue: Schema.Number },
			{ topic: "workspace" },
		) {}
		const CountIssues = Query.make("CountIssues", {
			payload: { workspace: Schema.String },
			success: Schema.Number,
			access: "anyone",
			refreshOn: ({ payload }) => [topic(IssuesChanged, payload.workspace)],
		});
		const Touch = Command.make("Touch", {
			payload: { workspace: Schema.String },
			access: "anyone",
		});
		let runs = 0;
		const handlers = Api.handle({
			CountIssues: () => Effect.sync(() => runs++),
			Touch: ({ workspace }: { readonly workspace: string }) =>
				IssuesChanged.dispatch({ workspace, issue: 1 }),
		} as never);
		await using app = serve(
			{
				api: [
					{
						file: "app/api.server.ts",
						shared: { CountIssues, Touch },
						server: { default: handlers },
					},
				],
			},
			Bus.memory,
		);
		const next = await open(app, "CountIssues", { workspace: "acme" });
		expect(await next()).toMatchObject({ _tag: "Chunk", values: [0] });

		// Another workspace's change doesn't rerun it; its own does.
		await app.rpc(Touch, { workspace: "globex" });
		await app.rpc(Touch, { workspace: "acme" });
		expect(await next()).toMatchObject({ _tag: "Chunk", values: [1] });
	});

	it("keys a topic by its value, its tag, or a row's primary key", () => {
		class Row {
			static readonly primaryKey = "id";
			readonly id: number;
			constructor(id: number) {
				this.id = id;
			}
		}
		const Shipped = Event.Class<never>("Shipped")({ shop: Schema.String }, { topic: "shop" });
		expect(topic(Shipped, "s1")).toEqual(liveTopic("event:Shipped:s1"));
		expect(topic("Shipped" as never, 7)).toEqual(liveTopic("event:Shipped:7"));
		expect(topic({ tag: "Shipped" }, new Row(3))).toEqual(liveTopic("event:Shipped:3"));
		// @ts-expect-error: a scoped Event's key has its topic field's type.
		topic(Shipped, 1);
		expect(() =>
			// @ts-expect-error: the topic is one of the Event's fields.
			Event.Class<never>("Bad")({ shop: Schema.String }, { topic: "nope" }),
		).toThrow(/isn't one of its fields/);
	});

	it.effect("gives a live Query's first result where one is wanted", () =>
		Effect.gen(function* () {
			expect(yield* firstOf(Stream.make(1, 2))).toBe(1);
			expect(yield* firstOf(Effect.succeed(3))).toBe(3);
		}),
	);
});
