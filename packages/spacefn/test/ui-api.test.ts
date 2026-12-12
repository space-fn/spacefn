import { describe, expect, it } from "@effect/vitest";
import { Cause, Context, Effect, Exit, Layer, Option, Ref, Schema, Stream } from "effect";
import { HttpServerRequest } from "effect/http";
import { Route } from "effect/ui";
import { Html } from "effect/ui/html";

import { Auth } from "../src/auth/auth.ts";
import { Api, RPC_MAX_BYTES } from "../src/http/api.ts";
import { Conflict, NotFound } from "../src/http/errors.ts";
import { Endpoint } from "../src/http/route.ts";
import { clientAddress } from "../src/services/rate-limit.ts";
import { pageView } from "../src/ui-internal.ts";
import { apiServices, remote, RPC_PATH } from "../src/ui/api.ts";
import { Command, FieldErrors, Query } from "../src/ui/define.ts";
import { decodeSearch, Page } from "../src/ui/page.ts";
import { serve } from "./serve.ts";

// The shared api.ts: what the browser and the server both see.
const Todo = Schema.Struct({ id: Schema.Number, title: Schema.String });

const ListTodos = Query.make("ListTodos", {
	success: Schema.Array(Todo),
	access: "anyone",
	staleTime: "1 second",
});

const FindTodo = Query.make("FindTodo", {
	payload: { id: Schema.FiniteFromString },
	success: Todo,
	errors: [NotFound],
	access: "anyone",
	staleTime: "1 second",
});

const AddTodo = Command.make("AddTodo", {
	payload: { title: Schema.NonEmptyString },
	success: Todo,
	errors: [Conflict],
	access: "authenticated",
});

const Explode = Command.make("Explode", { access: "anyone" });

const WhoAmI = Query.make("WhoAmI", {
	success: Schema.String,
	access: "anyone",
	staleTime: "1 second",
});

const Live = Query.make("Live", {
	success: Schema.Number,
	access: "anyone",
	refreshOn: [],
});

const shared = { ListTodos, FindTodo, AddTodo, Explode, WhoAmI, notAService: 1 };

// The app's own service, which only the server has.
class Store extends Context.Service<Store, Ref.Ref<ReadonlyArray<typeof Todo.Type>>>()(
	"test/Store",
) {}

// The api.server.ts beside it.
const server = Api.handle({
	ListTodos: () => Effect.flatMap(Store, Ref.get),
	FindTodo: ({ id }: { readonly id: number }) =>
		Effect.flatMap(Store, Ref.get).pipe(
			Effect.flatMap((todos) => {
				const todo = todos.find((t) => t.id === id);
				return todo ? Effect.succeed(todo) : Effect.fail(new NotFound({ message: "No todo" }));
			}),
		),
	AddTodo: ({ title }: { readonly title: string }) =>
		Effect.gen(function* () {
			const store = yield* Store;
			if (title === "taken") return yield* new Conflict({ message: "Taken" });
			const todo = { id: (yield* Ref.get(store)).length + 1, title };
			yield* Ref.update(store, (todos) => [...todos, todo]);
			return todo;
		}),
	Explode: () => Effect.fail(new Error("boom")),
	WhoAmI: () => clientAddress,
});

const store = Layer.effect(
	Store,
	Ref.make<ReadonlyArray<typeof Todo.Type>>([{ id: 1, title: "Write" }]),
);

/** Signed in as whoever the `x-user` header names. */
const users = Layer.succeed(
	Auth,
	Auth.of({
		current: Effect.map(Effect.serviceOption(HttpServerRequest.HttpServerRequest), (request) =>
			Option.flatMap(request, (found) => Option.fromUndefinedOr(found.headers["x-user"])).pipe(
				Option.map((name) => ({ name })),
			),
		),
		keyOf: (user) => (user as { name: string }).name,
		login: () => Effect.void,
		logout: Effect.void,
		logoutAll: () => Effect.void,
		deleteExpiredSessions: Effect.void,
		can: () => Effect.succeed(true),
		token: () => Effect.succeed(""),
		revokeTokens: () => Effect.void,
		tokens: () => Effect.succeed([]),
		revokeToken: () => Effect.void,
	}),
);

const api = [{ file: "app/api.server.ts", shared, server: { default: server } }];

/** One RPC call, as the browser sends it, with the request's headers. */
const call = async (
	app: ReturnType<typeof serve>,
	key: string,
	payload: unknown,
	headers: Record<string, string> = {},
) => {
	const response = await app.fetch(RPC_PATH, {
		method: "POST",
		headers: { origin: "http://app.test", "content-type": "application/ndjson", ...headers },
		body: `${JSON.stringify({ _tag: "Request", id: "1", tag: key, payload, headers: [] })}\n`,
	});
	return JSON.parse((await response.text()).trim().split("\n")[0]!) as {
		/** `Defect` when the call died. */
		readonly _tag: string;
		readonly exit?: {
			readonly _tag: string;
			readonly value?: unknown;
			readonly cause?: ReadonlyArray<{ readonly _tag: string; readonly error?: unknown }>;
		};
	};
};

describe("Query and Command", () => {
	it("declares one RPC per Query and Command a shared file exports", () => {
		expect(apiServices([shared, { ListTodos }]).map((service) => service.key)).toEqual([
			"AddTodo",
			"Explode",
			"FindTodo",
			"ListTodos",
			"WhoAmI",
		]);
	});

	it("answers Queries and runs Commands over RPC, as the signed-in user", async () => {
		await using app = serve({ api }, Layer.mergeAll(store, users));
		expect((await call(app, "ListTodos", {})).exit).toMatchObject({
			_tag: "Success",
			value: [{ id: 1, title: "Write" }],
		});
		expect((await call(app, "AddTodo", { title: "Ship" }, { "x-user": "ada" })).exit).toMatchObject(
			{
				_tag: "Success",
				value: { id: 2, title: "Ship" },
			},
		);
		expect((await call(app, "FindTodo", { id: "2" })).exit).toMatchObject({
			_tag: "Success",
			value: { title: "Ship" },
		});
	});

	it("gives handlers the client's address from the server, never from a header", async () => {
		const spoofed = { "cf-connecting-ip": "6.6.6.6" };
		await using app = serve({ api }, Layer.mergeAll(store, users), "203.0.113.7");
		expect((await call(app, "WhoAmI", {}, spoofed)).exit).toMatchObject({
			_tag: "Success",
			value: "203.0.113.7",
		});
		await using unknown = serve({ api }, Layer.mergeAll(store, users));
		expect((await call(unknown, "WhoAmI", {}, spoofed)).exit).toMatchObject({
			_tag: "Success",
			value: "unknown",
		});
	});

	it("gives the page declared errors and field errors, and makes the rest defects", async () => {
		await using app = serve({ api }, Layer.mergeAll(store, users));
		const failure = async (key: string, payload: unknown, headers?: Record<string, string>) => {
			const answer = await call(app, key, payload, headers);
			return answer.exit?.cause?.[0] ?? answer;
		};
		expect(await failure("FindTodo", { id: "9" })).toMatchObject({
			_tag: "Fail",
			error: { _tag: "NotFound" },
		});
		expect(await failure("AddTodo", { title: "taken" }, { "x-user": "ada" })).toMatchObject({
			_tag: "Fail",
			error: { _tag: "Conflict" },
		});
		expect(await failure("AddTodo", { title: "" }, { "x-user": "ada" })).toMatchObject({
			_tag: "Fail",
			error: { _tag: "FieldErrors", fields: { title: [expect.any(String)] } },
		});
		// Not signed in: access is not a declared error, so the page sees a defect.
		expect(await failure("AddTodo", { title: "Ship" })).toMatchObject({ _tag: "Defect" });
		expect(await failure("Explode", {})).toMatchObject({ _tag: "Defect" });
	});

	it("gives the browser a Query's server defect as a failure, and a broken connection as a defect", async () => {
		const services = apiServices([shared, { Live }]);
		const service = (key: string) => services.find((found) => found.key === key)!;
		const boom = new Error("boom");
		const broken = { _tag: "RpcClientError" };
		const dies = () => Effect.die(boom);
		const run = (effect: unknown) =>
			Effect.runPromiseExit(effect as Effect.Effect<unknown, unknown>);
		const reasons = (exit: Exit.Exit<unknown, unknown>) =>
			Exit.isFailure(exit) ? exit.cause.reasons.map((reason) => reason._tag) : [];

		const query = await run(remote(dies, service("ListTodos"))({}));
		expect(reasons(query)).toEqual(["Fail"]);
		expect(Exit.isFailure(query) && Cause.squash(query.cause)).toBe(boom);
		const live = await run(
			Stream.runDrain(remote(() => Stream.die(boom), service("Live"))({}) as never),
		);
		expect(reasons(live)).toEqual(["Fail"]);
		expect(reasons(await run(remote(() => Effect.fail(broken), service("ListTodos"))({})))).toEqual(
			["Die"],
		);
		expect(reasons(await run(remote(dies, service("Explode"))({})))).toEqual(["Die"]);
	});

	it("makes field errors from a payload's schema", () => {
		const error = Schema.decodeUnknownExit(Schema.Struct({ title: Schema.NonEmptyString }))({
			title: "",
		});
		expect(error._tag).toBe("Failure");
		expect(new FieldErrors({ fields: { title: ["x"] } }).fields).toEqual({ title: ["x"] });
	});

	it("fails to start when a declared Query or Command has no handler", async () => {
		await using app = serve(
			{ api: [{ file: "app/api.server.ts", shared, server: { default: Api.handle({}) } }] },
			store,
		);
		await expect(app.fetch("/")).rejects.toThrow(
			"No api.server.ts handles AddTodo, Explode, FindTodo, ListTodos, WhoAmI",
		);
	});

	it("fails to start on a handler for something undeclared, or a wrong default export", async () => {
		for (const [server, message] of [
			[
				Api.handle({ Nope: () => Effect.void } as never),
				"Nope is not a Query, Command or websocket Channel",
			],
			[{}, "not Api.handle"],
		] as const) {
			await using app = serve({
				api: [{ file: "app/x.server.ts", shared: {}, server: { default: server as never } }],
			});
			await expect(app.fetch("/")).rejects.toThrow(message);
		}
	});
});

describe("Endpoint params", () => {
	it("loads a Query param with the App's handler, and 404s when it names nothing", async () => {
		const show = Endpoint.get({ params: { id: FindTodo }, access: "anyone" }).handle(({ params }) =>
			Effect.succeed(params.id.title),
		);
		await using app = serve(
			{
				api,
				routes: [
					{
						path: "/todos/:id",
						params: ["id"],
						file: "app/routes/todos/[id].ts",
						module: { default: show },
					},
				],
			},
			Layer.mergeAll(store, users),
		);
		expect(await (await app.fetch("/todos/1")).text()).toBe("Write");
		expect((await app.fetch("/todos/9")).status).toBe(404);
		expect((await app.fetch("/todos/x")).status).toBe(404);
	});

	it("checks the sign-in, loads the params, then runs the policy with them", async () => {
		const show = Endpoint.get({
			params: { id: FindTodo },
			access: {
				authenticated: ({ user, params }) =>
					Effect.succeed((user as { name: string }).name === "ada" && params.id.title === "Write"),
			},
		}).handle(({ params }) => Effect.succeed(params.id.title));
		await using app = serve(
			{
				api,
				routes: [
					{
						path: "/todos/:id",
						params: ["id"],
						file: "app/routes/todos/[id].ts",
						module: { default: show },
					},
				],
			},
			Layer.mergeAll(store, users),
		);
		const as = (user: string) => ({ headers: { "x-user": user } });
		expect(await (await app.fetch("/todos/1", as("ada"))).text()).toBe("Write");
		expect((await app.fetch("/todos/1", as("bob"))).status).toBe(403);
		expect((await app.fetch("/todos/9", as("ada"))).status).toBe(404);
		// Nobody signed in is turned away before anything is loaded.
		expect((await app.fetch("/todos/9")).status).toBe(401);
	});

	it("refuses an RPC body over the limit with a 413", async () => {
		await using app = serve({ api }, Layer.mergeAll(store, users));
		const send = (body: BodyInit, headers: Record<string, string> = {}) =>
			app.fetch(RPC_PATH, {
				method: "POST",
				headers: { origin: "http://app.test", "content-type": "application/ndjson", ...headers },
				body,
				duplex: "half",
			} as RequestInit);
		expect((await send("x".repeat(RPC_MAX_BYTES + 1))).status).toBe(413);
		// Without a content-length, the read itself stops at the limit.
		const chunk = new TextEncoder().encode("x".repeat(64 * 1024));
		let sent = 0;
		const stream = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (sent > RPC_MAX_BYTES * 2) return controller.close();
				sent += chunk.byteLength;
				controller.enqueue(chunk);
			},
		});
		expect((await send(stream)).status).toBe(413);
	});
});

describe("Page", () => {
	const TodoPage = Page.params({ id: FindTodo }).make({
		init: () => ({}),
		update: ($) => $.model,
		view: (h) => h.h1(`Todo ${h.props.params.id.title}`),
	});
	const Private = Page.params({ n: Schema.FiniteFromString })
		.access("authenticated")
		.make({
			init: () => ({}),
			update: ($) => $.model,
			view: (h) => h.p(`Number ${h.props.params.n}`),
		});
	const Even = Page.params({ n: Schema.FiniteFromString })
		.access(({ payload }) => Effect.succeed(Number(payload.n) % 2 === 0))
		.make({
			init: () => ({}),
			update: ($) => $.model,
			view: (h) => h.p("Even"),
		});

	const Owned = Page.params({ id: FindTodo })
		.access({
			authenticated: ({ user, params }) =>
				Effect.succeed((user as { name: string }).name === "ada" && params.id.title === "Write"),
		})
		.make({
			init: () => ({}),
			update: ($) => $.model,
			view: (h) => h.p(`Owned ${h.props.params.id.title}`),
		});

	const Found = Page.search({ q: Schema.String }).make({
		init: () => ({}),
		update: ($) => $.model,
		view: (h) => h.p(`Searching ${h.props.search.q ?? "nothing"}`),
	});
	Page.search({ q: Schema.String }).make({
		init: () => ({}),
		update: ($) => $.model,
		// @ts-expect-error: the page declares no `qq` search key.
		view: (h) => h.p(`${h.props.search.qq}`),
	});

	const AppRoute = Route.union({
		Find: Route.make("/find", { search: { q: Schema.optional(Schema.String) } }),
		TodosId: Route.make("/todos/:id", { params: { id: Schema.String } }),
		PrivateN: Route.make("/private/:n", { params: { n: Schema.String } }),
		EvenN: Route.make("/even/:n", { params: { n: Schema.String } }),
		OwnedId: Route.make("/owned/:id", { params: { id: Schema.String } }),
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
				Find: (route) => pageView(h, Found, route, "find"),
				TodosId: (route) => pageView(h, TodoPage, route, "todos"),
				PrivateN: (route) => pageView(h, Private, route, "private"),
				EvenN: (route) => pageView(h, Even, route, "even"),
				OwnedId: (route) => pageView(h, Owned, route, "owned"),
			}),
	});
	const page = (path: `/${string}`, tag: string) => ({
		path,
		params: [path.split(":")[1]!],
		file: `app/routes${path}.ts`,
		tag,
	});
	const ui = {
		pages: [
			{ path: "/find" as const, params: [], file: "app/routes/find.ts", tag: "Find" },
			page("/todos/:id", "TodosId"),
			page("/private/:n", "PrivateN"),
			page("/even/:n", "EvenN"),
			page("/owned/:id", "OwnedId"),
		],
		module: {
			App,
			AppRoute,
			tags: () => "",
			pages: { Find: Found, TodosId: TodoPage, PrivateN: Private, EvenN: Even, OwnedId: Owned },
		},
	};

	it("renders a Page with its Query param loaded, and 404s when it names nothing", async () => {
		await using app = serve({ ui, api }, Layer.mergeAll(store, users));
		const response = await app.fetch("/todos/1");
		expect(response.status).toBe(200);
		expect(await response.text()).toContain("<h1>Todo Write</h1>");
		expect((await app.fetch("/todos/9")).status).toBe(404);
	});

	it("decodes a Schema param, and 404s when it doesn't", async () => {
		await using app = serve({ ui, api }, Layer.mergeAll(store, users));
		const response = await app.fetch("/private/7", { headers: { "x-user": "ada" } });
		expect(await response.text()).toContain("<p>Number 7</p>");
		expect((await app.fetch("/private/x", { headers: { "x-user": "ada" } })).status).toBe(404);
	});

	it("sends a visitor to /login and back, and answers a refused one with 403", async () => {
		await using app = serve({ ui, api }, Layer.mergeAll(store, users));
		const visitor = await app.fetch("/private/7?tab=a", { redirect: "manual" });
		expect(visitor.status).toBe(303);
		expect(visitor.headers.get("location")).toBe("/login?to=%2Fprivate%2F7%3Ftab%3Da");
		expect((await app.fetch("/even/2")).status).toBe(200);
		expect((await app.fetch("/even/3")).status).toBe(403);
	});

	it("runs a Page's policy with its params loaded, after the sign-in", async () => {
		await using app = serve({ ui, api }, Layer.mergeAll(store, users));
		const as = (user: string) => ({ headers: { "x-user": user }, redirect: "manual" as const });
		expect(await (await app.fetch("/owned/1", as("ada"))).text()).toContain("<p>Owned Write</p>");
		expect((await app.fetch("/owned/1", as("bob"))).status).toBe(403);
		expect((await app.fetch("/owned/9", as("ada"))).status).toBe(404);
		// Nobody signed in goes to /login before anything is loaded.
		expect((await app.fetch("/owned/9", { redirect: "manual" })).status).toBe(303);
	});

	it("gives a Page the search params it names, from the URL", async () => {
		await using app = serve({ ui, api }, Layer.mergeAll(store, users));
		expect(await (await app.fetch("/find?q=tea")).text()).toContain("<p>Searching tea</p>");
		expect(await (await app.fetch("/find")).text()).toContain("<p>Searching nothing</p>");
	});
});

describe("decodeSearch", () => {
	it("decodes each declared key and drops one that is missing or doesn't decode", () => {
		const fields = { q: Schema.String, page: Schema.FiniteFromString };
		expect(decodeSearch(fields, { q: "milk", page: "2", other: "x" })).toEqual({
			q: "milk",
			page: 2,
		});
		expect(decodeSearch(fields, { page: "abc" })).toEqual({});
	});
});
