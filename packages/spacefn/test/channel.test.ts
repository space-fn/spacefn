import { describe, expect, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Route } from "effect/ui";
import { Html } from "effect/ui/html";

import { Api } from "../src/http/api.ts";
import {
	channelInfo,
	channelsOf,
	channelTopic,
	make,
	type ParamsOf,
} from "../src/realtime/channel.ts";
import { ChannelClient, channelSubscription, rpcChannelClient } from "../src/realtime/client.ts";
import { sseEvent } from "../src/realtime/sse.ts";
import { Bus } from "../src/services/bus.ts";
import { pageView } from "../src/ui-internal.ts";
import { Command } from "../src/ui/define.ts";
import { Page } from "../src/ui/page.ts";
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
		const next = reader(await app.rpc({ key: "channel:orders/:id" }, { id: "42" }));
		// The first message says the subscription is open.
		expect(JSON.parse(await next("\n"))).toMatchObject({
			_tag: "Chunk",
			values: [{ _tag: "~spacefn/ChannelOpened" }],
		});
		await app.rpc(Ship, { id: "42" });
		expect(JSON.parse(await next("\n"))).toMatchObject({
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

describe("the browser's ChannelClient", () => {
	const info = channelInfo(OrderChannel)!;
	const opened = { _tag: "~spacefn/ChannelOpened" };

	it.effect("drops the open marker, and reconnects after a break with Reconnected", () =>
		Effect.gen(function* () {
			const calls: unknown[] = [];
			const answers = [
				Stream.make(opened, { _tag: "Shipped", at: "1" }),
				Stream.fail({ _tag: "RpcClientError" }),
				Stream.make(opened, { _tag: "Cancelled" }),
			];
			const client = rpcChannelClient((tag, payload) => {
				calls.push([tag, payload]);
				return answers.shift() ?? Stream.never;
			});
			const fiber = yield* client
				.subscribe(info, { id: "42" })
				.pipe(Stream.take(3), Stream.runCollect, Effect.forkChild);
			yield* TestClock.adjust("1 minute");
			expect(yield* Fiber.join(fiber)).toEqual([
				{ _tag: "Shipped", at: "1" },
				{ _tag: "Reconnected", channel: "orders/:id" },
				{ _tag: "Cancelled" },
			]);
			expect(calls[0]).toEqual(["channel:orders/:id", { id: "42" }]);
			expect(calls).toHaveLength(3);
		}),
	);

	it.effect("stops when access refuses the subscription", () =>
		Effect.gen(function* () {
			let calls = 0;
			const client = rpcChannelClient(() => {
				calls++;
				return Stream.fail({ _tag: "Forbidden" });
			});
			const fiber = yield* client
				.subscribe(info, { id: "42" })
				.pipe(Stream.runCollect, Effect.forkChild);
			yield* TestClock.adjust("1 minute");
			expect(yield* Fiber.join(fiber)).toEqual([]);
			expect(calls).toBe(1);
		}),
	);

	it.effect("subscribes a Page's Subscription with its params, keyed on them", () =>
		Effect.gen(function* () {
			const subscription = channelSubscription(info, { id: "42" });
			expect(subscription.key).toBe('channel orders/::id:"42"');
			const seen = yield* Stream.runCollect(subscription.stream).pipe(
				Effect.provide(
					Layer.succeed(ChannelClient, {
						subscribe: (_, params) => Stream.make(params),
					}),
				),
			);
			expect(seen).toEqual([{ id: "42" }]);
			// The server has no ChannelClient: nothing.
			expect(yield* Stream.runCollect(subscription.stream)).toEqual([]);
		}),
	);
});

describe("Page.channel", () => {
	const Model = Schema.Struct({ status: Schema.String });
	const OrderPage = Page.params({ id: Schema.String })
		.model(Model)
		.channel(OrderChannel, ({ params }) => ({ id: params.id }))
		.make({
			init: () => ({ status: "placed" }),
			update: ($, message) => {
				switch (message._tag) {
					case "Shipped":
						return { status: `shipped at ${message.at}` };
					case "Cancelled":
						return { status: "cancelled" };
					case "Reconnected":
						return $.model;
				}
			},
			view: (h, model) => h.p(`Order ${h.props.params.id}: ${model.status}`),
		});
	const AppRoute = Route.union({
		OrdersId: Route.make("/orders/:id", { params: { id: Schema.String } }),
	});
	const App = Html.component({
		name: "App",
		props: Schema.Struct({ route: AppRoute }),
		model: Schema.Struct({}),
		message: Schema.Never,
	}).make({
		init: () => ({}),
		update: ($) => $.model,
		view: (h) =>
			AppRoute.match(h.props.route, {
				OrdersId: (route) => pageView(h, OrderPage, route, "orders"),
			}),
	});
	const ui = {
		pages: [
			{
				path: "/orders/:id" as const,
				params: ["id"],
				file: "app/routes/orders/[id].ts",
				tag: "OrdersId",
			},
		],
		module: { App, AppRoute, tags: () => "", pages: { OrdersId: OrderPage } },
	};

	it("renders on the server, where nothing subscribes", async () => {
		await using app = serve({ ui, api }, Bus.memory);
		const response = await app.fetch("/orders/42");
		expect(response.status).toBe(200);
		expect(await response.text()).toContain("<p>Order 42: placed</p>");
	});
});
