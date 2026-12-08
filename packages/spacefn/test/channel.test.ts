import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema, Stream } from "effect";

import { Api } from "../src/http/api.ts";
import { channelsOf, channelTopic, make, type ParamsOf } from "../src/realtime/channel.ts";
import { sseEvent } from "../src/realtime/sse.ts";
import { Bus } from "../src/services/bus.ts";
import { Command } from "../src/ui/define.ts";
import { serve } from "./serve.ts";

const Shipped = Schema.TaggedStruct("Shipped", { at: Schema.String });
const Cancelled = Schema.TaggedStruct("Cancelled", {});
const OrderUpdate = Schema.Union([Shipped, Cancelled]);

// The shared api.ts.
const OrderChannel = make("orders/:id", {
	messages: OrderUpdate,
	access: ({ params }) => Effect.succeed(params.id !== "secret"),
});
const FeedChannel = make("feed/:room", {
	messages: OrderUpdate,
	access: "anyone",
	transport: "sse",
});
const Ship = Command.make("Ship", { payload: { id: Schema.String }, access: "anyone" });

// The api.server.ts: any server code broadcasts.
const server = Api.handle({
	Ship: ({ id }: { readonly id: string }) =>
		Effect.gen(function* () {
			yield* OrderChannel.broadcast({ id }, { _tag: "Shipped", at: "noon" });
			yield* FeedChannel.broadcast({ room: id }, { _tag: "Cancelled" });
		}),
} as never);

const api = [
	{
		file: "app/api.server.ts",
		shared: { OrderChannel, FeedChannel, Ship },
		server: { default: server },
	},
];

/** Reads a response body chunk by chunk, until `until` shows up. */
const reader = (response: Response) => {
	const read = response.body!.pipeThrough(new TextDecoderStream()).getReader();
	let buffer = "";
	const next = async (until: string): Promise<string> => {
		while (!buffer.includes(until)) {
			const { value, done } = await read.read();
			if (done) throw new Error(`stream ended before ${until}: ${buffer}`);
			buffer += value;
		}
		const at = buffer.indexOf(until) + until.length;
		const seen = buffer.slice(0, at);
		buffer = buffer.slice(at);
		return seen;
	};
	return Object.assign(next, { cancel: () => read.cancel() });
};

describe("Channel.make", () => {
	it("types the params its path names", () => {
		const params: ParamsOf<"teams/:team/rooms/:room"> = { team: "a", room: "b" };
		expect(params).toEqual({ team: "a", room: "b" });
		expect(OrderChannel.path).toBe("orders/:id");
		expect(OrderChannel.transport).toBe("rpc");
	});

	it("refuses a path that isn't names and :params", () => {
		expect(() => make("orders/:id/:id", { messages: OrderUpdate, access: "anyone" })).toThrow(
			/names :id twice/,
		);
		expect(() => make("orders/{id}", { messages: OrderUpdate, access: "anyone" })).toThrow(
			/each segment/,
		);
		expect(() => make("orders//x", { messages: OrderUpdate, access: "anyone" })).toThrow();
	});

	it("gives an sse Channel's URL with its params in the query", () => {
		expect(FeedChannel.url({ room: "a b" })).toBe("/_space/channels/feed/:room?room=a+b");
	});

	it("lists each Channel once, and refuses two with one path", () => {
		expect(
			channelsOf([{ OrderChannel }, { again: OrderChannel, FeedChannel }]).map((c) => c.path),
		).toEqual(["feed/:room", "orders/:id"]);
		const twin = make("orders/:id", { messages: OrderUpdate, access: "anyone" });
		expect(() => channelsOf([{ OrderChannel, twin }])).toThrow(/Two Channels/);
	});

	it.effect("broadcasts the encoded message on the topic of its params", () =>
		Effect.scoped(
			Effect.gen(function* () {
				const messages = yield* Bus.subscribe(channelTopic("orders/:id", { id: "42" }));
				yield* OrderChannel.broadcast({ id: "42" }, { _tag: "Shipped", at: "noon" });
				yield* OrderChannel.broadcast({ id: "7" }, { _tag: "Cancelled" });
				yield* OrderChannel.broadcast({ id: "42" }, { _tag: "Cancelled" });
				const seen = yield* Stream.runCollect(Stream.take(messages, 2));
				expect(seen.map((json) => JSON.parse(json))).toEqual([
					{ _tag: "Shipped", at: "noon" },
					{ _tag: "Cancelled" },
				]);
			}),
		).pipe(Effect.provide(Bus.memory)),
	);
});

describe("an sse Channel", () => {
	it("names each event by its message's _tag", () => {
		expect(sseEvent('{"_tag":"Shipped"}')).toBe('event: Shipped\ndata: {"_tag":"Shipped"}\n\n');
		expect(sseEvent("1")).toBe("event: message\ndata: 1\n\n");
	});

	it("streams what's broadcast to its params as events", async () => {
		await using app = serve({ api }, Bus.memory);
		const response = await app.fetch(FeedChannel.url({ room: "42" }));
		expect(response.headers.get("content-type")).toBe("text/event-stream");
		const next = reader(response);
		await next(": open\n\n");
		await app.rpc(Ship, { id: "7" });
		await app.rpc(Ship, { id: "42" });
		expect(await next("\n\n")).toBe('event: Cancelled\ndata: {"_tag":"Cancelled"}\n\n');
		await next.cancel();
	});

	it("answers 404 for no such Channel, and 400 without its params", async () => {
		await using app = serve({ api }, Bus.memory);
		expect((await app.fetch("/_space/channels/nothing")).status).toBe(404);
		expect((await app.fetch("/_space/channels/feed/:room")).status).toBe(400);
		// An rpc Channel isn't served over SSE.
		expect((await app.fetch(OrderChannel.url({ id: "1" }))).status).toBe(404);
	});
});

describe("an rpc Channel", () => {
	it("streams what's broadcast to its params, once access lets the caller in", async () => {
		await using app = serve({ api }, Bus.memory);
		// The answer starts with its first message: subscribe, let it open, then broadcast.
		const answer = app.rpc({ key: "channel:orders/:id" }, { id: "42" });
		await new Promise((resolve) => setTimeout(resolve, 20));
		await app.rpc(Ship, { id: "42" });
		const next = reader(await answer);
		const line = await next("\n");
		expect(JSON.parse(line)).toMatchObject({
			_tag: "Chunk",
			values: [{ _tag: "Shipped", at: "noon" }],
		});
		await next.cancel();
	});

	it("fails with Forbidden when access refuses", async () => {
		await using app = serve({ api }, Bus.memory);
		const response = await app.rpc({ key: "channel:orders/:id" }, { id: "secret" });
		const line = await reader(response)("\n");
		expect(line).toMatch(/"_tag":"Exit".*Forbidden/);
	});
});
