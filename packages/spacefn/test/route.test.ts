import { afterEach, describe, expect, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServer } from "effect/http";

import { entriesToRecord } from "../src/http/body.ts";
import { Conflict, NotFound } from "../src/http/errors.ts";
import { Input } from "../src/http/input.ts";
import { Endpoint, routesLayer } from "../src/http/route.ts";
import type { ManifestRoute, Unchecked } from "../src/manifest.ts";

const entry = (
	path: `/${string}`,
	value: unknown,
	catchAll?: string,
): Unchecked<ManifestRoute> => ({
	path,
	params: [],
	...(catchAll ? { catchAll } : {}),
	file: `app/routes${path}.ts`,
	module: { default: value },
});

let dispose: (() => Promise<void>) | undefined;
afterEach(() => dispose?.());

const serve = (routes: readonly Unchecked<ManifestRoute>[]) => {
	const app = HttpRouter.toWebHandler(
		routesLayer(routes).pipe(Layer.provide(HttpServer.layerServices)),
		{ disableLogger: true },
	);
	dispose = app.dispose;
	return async (path: string, init?: RequestInit) => {
		const response = await app.handler(new Request(`http://app.test${path}`, init));
		return { status: response.status, headers: response.headers, body: await response.text() };
	};
};

const todos = [
	Endpoint.get({ params: { id: Schema.FiniteFromString }, access: "anyone" }).handle(({ params }) =>
		params.id === 404
			? Effect.fail(new NotFound({ message: `No todo ${params.id}` }))
			: Effect.succeed({ id: params.id }),
	),
	Endpoint.delete({ access: "anyone" }).handle(() => Effect.succeed(undefined)),
];

describe("routesLayer", () => {
	it("serves each method's value and answers typed errors", async () => {
		const fetch = serve([entry("/todos/:id", todos)]);
		expect(await fetch("/todos/7")).toMatchObject({ status: 200, body: '{"id":7}' });
		expect(await fetch("/todos/404")).toMatchObject({
			status: 404,
			body: '{"error":"NotFound","message":"No todo 404"}',
		});
		expect((await fetch("/todos/7", { method: "DELETE" })).status).toBe(204);
	});

	it("answers params that do not decode with 404", async () => {
		const fetch = serve([entry("/todos/:id", todos)]);
		expect((await fetch("/todos/abc")).status).toBe(404);
	});

	it("answers an unhandled method with 405 and Allow", async () => {
		const fetch = serve([entry("/todos/:id", todos)]);
		const response = await fetch("/todos/7", { method: "POST" });
		expect(response.status).toBe(405);
		expect(response.headers.get("allow")).toBe("GET, DELETE");
	});

	it("reports a catch-all under its own name and decodes the query", async () => {
		const files = Endpoint.get({
			params: { path: Schema.String },
			query: Schema.Struct({ size: Schema.optional(Schema.Literals(["s", "l"])) }),
			access: "anyone",
		}).handle(({ params, query }) =>
			Effect.succeed({ path: params.path, size: query.size ?? null }),
		);
		const fetch = serve([entry("/files/*", files, "path")]);
		expect((await fetch("/files/a/b.png?size=l")).body).toBe('{"path":"a/b.png","size":"l"}');
		const bad = await fetch("/files/a.png?size=xl");
		expect(bad.status).toBe(400);
		expect(JSON.parse(bad.body)).toMatchObject({ error: "BadRequest", message: "Invalid query" });
	});

	it("serves a catch-all's own folder and the root, without the param", async () => {
		const docs = Endpoint.get({ access: "anyone" }).handle(() =>
			Effect.map(Input.params(Schema.Struct({ path: Schema.optional(Schema.String) })), (p) => ({
				path: p.path ?? null,
			})),
		);
		const root = Endpoint.get({ access: "anyone" }).handle(() =>
			Effect.map(Input.params(Schema.Struct({ rest: Schema.optional(Schema.String) })), (p) => ({
				rest: p.rest ?? null,
			})),
		);
		const fetch = serve([entry("/docs/*", docs, "path"), entry("/*", root, "rest")]);
		expect((await fetch("/docs")).body).toBe('{"path":null}');
		expect((await fetch("/docs/a/b")).body).toBe('{"path":"a/b"}');
		expect((await fetch("/")).body).toBe('{"rest":null}');
		expect((await fetch("/docsx")).body).toBe('{"rest":"docsx"}');
	});

	it("still reads params with Input.params", async () => {
		const legacy = Endpoint.get({ access: "anyone" }).handle(() =>
			Input.params(Schema.Struct({ id: Schema.String })),
		);
		const fetch = serve([entry("/raw/:id", legacy)]);
		expect((await fetch("/raw/a")).body).toBe('{"id":"a"}');
	});

	it("checks access before it reads the body", async () => {
		const Body = Schema.Struct({ n: Schema.Number });
		const fetch = serve([
			entry(
				"/private",
				Endpoint.post({ body: Body, access: "authenticated" }).handle(({ body }) =>
					Effect.succeed(body),
				),
			),
			entry(
				"/policy/:id",
				Endpoint.get({
					access: ({ payload }) => Effect.succeed(payload.id === "ok"),
				}).handle(() => Effect.succeed("yes")),
			),
		]);
		const post = { method: "POST", body: "{nope", headers: { "content-type": "application/json" } };
		expect((await fetch("/private", post)).status).toBe(401);
		expect((await fetch("/policy/ok")).body).toBe("yes");
		expect((await fetch("/policy/no")).status).toBe(403);
	});

	it.effect("fails at startup when a file does not export an Endpoint", () =>
		Effect.gen(function* () {
			for (const [value, message] of [
				[{ GET: Effect.succeed(1) }, "not an Endpoint"],
				[[], "not an Endpoint"],
				[
					[
						Endpoint.get({ access: "anyone" }).handle(() => Effect.void),
						Endpoint.get({ access: "anyone" }).handle(() => Effect.void),
					],
					"Two GET",
				],
			] as const) {
				const error = yield* Layer.build(
					routesLayer([entry("/x", value)]).pipe(Layer.provide(HttpRouter.layer)),
				).pipe(Effect.scoped, Effect.flip);
				expect(error).toMatchObject({ code: "ROUTE_EXPORT", file: "app/routes/x.ts" });
				expect(error.message).toContain(message);
			}
		}),
	);
});

class Teapot extends Schema.TaggedError<Teapot>()(
	"Teapot",
	{ brew: Schema.String },
	{ httpApiStatus: 418 },
) {}

class Undeclared extends Schema.TaggedError<Undeclared>()(
	"Undeclared",
	{},
	{ httpApiStatus: 402 },
) {}

const failing = Endpoint.get({
	params: { kind: Schema.String },
	success: Schema.Struct({ at: Schema.DateTimeUtcFromString }),
	errors: [Conflict, Teapot],
	access: "anyone",
}).handle(({ params }) =>
	Effect.gen(function* () {
		if (params.kind === "conflict") return yield* new Conflict({ message: "Taken" });
		if (params.kind === "teapot") return yield* new Teapot({ brew: "earl grey" });
		if (params.kind === "undeclared") return yield* new Undeclared({});
		return { at: DateTime.makeUnsafe("2026-01-02T03:04:05Z") };
	}),
);

describe("Endpoint success and errors", () => {
	it("encodes the value with success", async () => {
		const fetch = serve([entry("/brew/:kind", failing)]);
		expect(await fetch("/brew/ok")).toMatchObject({
			status: 200,
			body: '{"at":"2026-01-02T03:04:05.000Z"}',
		});
	});

	it("answers a declared error with its class's httpApiStatus", async () => {
		const fetch = serve([entry("/brew/:kind", failing)]);
		expect(await fetch("/brew/conflict")).toMatchObject({
			status: 409,
			body: '{"error":"Conflict","message":"Taken"}',
		});
		expect(await fetch("/brew/teapot")).toMatchObject({
			status: 418,
			body: '{"error":"Teapot","brew":"earl grey"}',
		});
	});

	it("answers an undeclared failure with 500", async () => {
		const fetch = serve([entry("/brew/:kind", failing)]);
		expect(await fetch("/brew/undeclared")).toMatchObject({
			status: 500,
			body: '{"error":"InternalError","message":"Something went wrong"}',
		});
	});

	it("types the handler's value by success", () => {
		Endpoint.get({ success: Schema.Number, access: "anyone" })
			// @ts-expect-error a string is not the declared Number
			.handle(() => Effect.succeed("one"));
	});
});

describe("Input.body", () => {
	const Todo = Schema.Struct({
		title: Schema.String,
		tags: Schema.optional(Schema.Array(Schema.String)),
	});
	const create = Endpoint.post({ body: Todo, limits: { maxBytes: 64 }, access: "anyone" }).handle(
		({ body }) => Effect.succeed({ created: body }),
	);
	const post = (body: BodyInit, type: string) => ({
		method: "POST",
		body,
		headers: { "content-type": type },
	});

	it("decodes JSON and URL-encoded forms, with repeated keys as arrays", async () => {
		const fetch = serve([entry("/todos", create)]);
		expect((await fetch("/todos", post('{"title":"a"}', "application/json"))).body).toBe(
			'{"created":{"title":"a"}}',
		);
		const form = await fetch(
			"/todos",
			post("title=b&tags=x&tags=y", "application/x-www-form-urlencoded"),
		);
		expect(form.body).toBe('{"created":{"title":"b","tags":["x","y"]}}');
	});

	it("refuses a form with more fields than maxFields", async () => {
		const few = Endpoint.post({
			body: Todo,
			limits: { maxFields: 3 },
			access: "anyone",
		}).handle(({ body }) => Effect.succeed({ created: body }));
		const fetch = serve([entry("/todos", few)]);
		const send = (form: string) => fetch("/todos", post(form, "application/x-www-form-urlencoded"));
		expect((await send("title=b&tags=x&tags=y")).status).toBe(200);
		const many = await send("title=b&tags=x&tags=y&tags=z");
		expect([many.status, many.body]).toEqual([
			400,
			'{"error":"BadRequest","message":"Too many fields (at most 3)"}',
		]);
	});

	it("reads keys named like Object's own as plain fields", () => {
		const record = entriesToRecord(
			new URLSearchParams("constructor=a&constructor=b&toString=c&__proto__=d"),
		);
		expect(record["constructor"]).toEqual(["a", "b"]);
		expect(record["toString"]).toBe("c");
		expect(record["__proto__"]).toBe("d");
		expect(({} as Record<string, unknown>)["d"]).toBeUndefined();
	});

	it("answers bad input with 400, too large with 413 and other types with 415", async () => {
		const fetch = serve([entry("/todos", create)]);
		const invalid = await fetch("/todos", post('{"title":1}', "application/json"));
		expect(invalid.status).toBe(400);
		expect(JSON.parse(invalid.body).issues).toEqual([
			{ path: "title", message: expect.any(String) },
		]);
		expect((await fetch("/todos", post("{nope", "application/json"))).status).toBe(400);
		const big = JSON.stringify({ title: "x".repeat(100) });
		expect((await fetch("/todos", post(big, "application/json"))).status).toBe(413);
		const streamed = new ReadableStream({
			start(controller) {
				controller.enqueue(new TextEncoder().encode(big));
				controller.close();
			},
		});
		expect(
			(
				await fetch("/todos", {
					...post(streamed, "application/json"),
					duplex: "half",
				} as RequestInit)
			).status,
		).toBe(413);
		expect((await fetch("/todos", post("title=a", "text/plain"))).status).toBe(415);
	});
});
