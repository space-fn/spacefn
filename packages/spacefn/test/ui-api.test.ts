import { describe, expect, it } from "@effect/vitest";
import { Context, Effect, Layer, Ref, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { AsyncResult } from "effect/reactivity";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { Command, Query, Route } from "effect/ui";
import { Html } from "effect/ui/html";

import { testApp } from "../src/testing.ts";
import { apiGroup, apiServices, RPC_PATH } from "../src/ui/api.ts";

// A shared file: what the browser and the server both see.
class GetCount extends Query.Service<GetCount>()("counter/GetCount", {
	success: Schema.Number,
	staleTime: "1 second",
}) {}

class AddToCount extends Command.Service<AddToCount>()("counter/AddToCount", {
	args: { by: Schema.Number },
	success: Schema.Number,
}) {}

class Reset extends Command.Service<Reset>()("counter/Reset") {}

const shared = { GetCount, AddToCount, Reset, notAService: 1 };

// The app's own service, which only the server has.
class Store extends Context.Service<Store, Ref.Ref<number>>()("test/Store") {}

// The *.server.ts file: the implementations, using the app's services.
const serverLayer = Layer.mergeAll(
	GetCount.toLayer(Effect.map(Store, (store) => () => Ref.get(store))),
	AddToCount.toLayer(
		Effect.map(
			Store,
			(store) =>
				({ by }) =>
					Ref.updateAndGet(store, (n) => n + by),
		),
	),
	Reset.toLayer(Effect.map(Store, (store) => () => Ref.set(store, 0))),
);

const AppRoute = Route.union({ Index: Route.make("/") });

const App = Html.component({
	name: "App",
	props: Schema.Struct({ route: AppRoute }),
	model: Schema.Struct({}),
	message: Schema.Never,
	queries: { count: { query: GetCount, args: () => ({}) } },
}).make({
	init: () => ({}),
	update: ($) => $.model,
	view: (h) =>
		AsyncResult.match(h.queries.count, {
			onInitial: () => h.p("Loading"),
			onFailure: () => h.p("Failed"),
			onSuccess: ({ value }) => h.p(`Count ${value}`),
		}),
});

const manifest = (apiLayer: unknown = serverLayer) => ({
	ui: {
		pages: [{ path: "/" as const, params: [], file: "app/routes/index.ts", tag: "Index" }],
		module: { App, AppRoute, tags: () => "", api: [shared], apiLayer },
	},
});

const store = Layer.effect(Store, Ref.make(3));

describe("server queries and commands", () => {
	it("declares one RPC per Query and Command service a shared file exports", () => {
		expect(apiServices([shared, { GetCount }]).map((service) => service.key)).toEqual([
			"counter/AddToCount",
			"counter/GetCount",
			"counter/Reset",
		]);
	});

	it("runs a page's queries on the server, with the app's services", async () => {
		await using app = testApp(manifest(), store);
		expect(await (await app.fetch("/")).text()).toContain("<p>Count 3</p>");
	});

	it("serves the queries and commands to the browser over RPC", async () => {
		await using app = testApp(manifest(), store);
		const call = Effect.gen(function* () {
			const client = (yield* RpcClient.make(apiGroup(apiServices([shared])), {
				flatten: true,
			})) as unknown as (tag: string, payload: unknown) => Effect.Effect<unknown>;
			const added = yield* client("counter/AddToCount", { by: 2 });
			const count = yield* client("counter/GetCount", {});
			yield* client("counter/Reset", {});
			return [added, count, yield* client("counter/GetCount", {})];
		}).pipe(
			Effect.scoped,
			Effect.provide(
				RpcClient.layerProtocolHttp({ url: `http://app.test${RPC_PATH}` }).pipe(
					Layer.provide([RpcSerialization.layerNdjson, FetchHttpClient.layer]),
					Layer.provide(
						Layer.succeed(FetchHttpClient.Fetch, ((input: RequestInfo | URL, init?: RequestInit) =>
							app.fetch(new Request(input, init))) as typeof fetch),
					),
				),
			),
		);
		expect(await Effect.runPromise(call)).toEqual([5, 5, 0]);
	});

	it("fails to start when a declared service has no implementation", async () => {
		await using app = testApp(manifest(Layer.empty), store);
		await expect(app.fetch("/")).rejects.toThrow(
			"No *.server.ts implements counter/AddToCount, counter/GetCount, counter/Reset",
		);
	});
});
