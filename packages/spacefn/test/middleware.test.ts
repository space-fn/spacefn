import { afterEach, describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http";

import { httpLayer, routerConfig } from "../src/http/app.ts";
import { cors } from "../src/http/cors.ts";
import { Unauthorized } from "../src/http/errors.ts";
import { canonicalUrl, middleware } from "../src/http/middleware.ts";
import { Endpoint } from "../src/http/route.ts";
import type { ManifestMiddleware, ManifestRoute } from "../src/manifest.ts";
import { captureLogs } from "./logs.ts";

const logged = captureLogs(/"content-disposition" header can't be sent/);

let dispose: (() => Promise<void>) | undefined;
afterEach(() => dispose?.());

const at = (path: `/${string}`, file: string): ManifestRoute => ({
	path,
	params: [],
	file,
	module: {
		default: Endpoint.get({ access: "anyone" }).handle(() => Effect.succeed(path.slice(1))),
	},
});

const hello = at("/hello", "app/routes/hello.ts");

/** A `_middleware.ts` in `folder` (under app/routes). */
const use = (folder: string, value: unknown) =>
	({
		folder,
		file: `${folder}/_middleware.ts`,
		module: { default: value },
	}) as unknown as ManifestMiddleware;

const serve = (mw: readonly ManifestMiddleware[], routes: readonly ManifestRoute[] = [hello]) => {
	const app = HttpRouter.toWebHandler(
		httpLayer({ routes, middleware: mw }).pipe(Layer.provide(HttpServer.layerServices)),
		{ disableLogger: true, routerConfig },
	);
	dispose = app.dispose;
	return async (path: string, headers?: Record<string, string>) => {
		const response = await app.handler(
			new Request(`http://app.test${path}`, headers ? { headers } : {}),
		);
		return { status: response.status, headers: response.headers, body: await response.text() };
	};
};

const trace = (name: string) =>
	middleware((next) =>
		Effect.map(next, (response) =>
			HttpServerResponse.setHeader(
				response,
				"x-trace",
				`${name}${response.headers["x-trace"] ? `,${response.headers["x-trace"]}` : ""}`,
			),
		),
	);

describe("middleware", () => {
	it("keeps answers out of shared caches unless they set their own Cache-Control", async () => {
		const fetch = serve([]);
		expect((await fetch("/hello")).headers.get("cache-control")).toBe("private, no-cache");
		expect((await fetch("/nope")).headers.get("cache-control")).toBe("private, no-cache");
		// A NUL byte is refused before a route or a database sees it.
		expect((await fetch("/hello%00")).status).toBe(400);
		expect((await fetch("/hello?q=a%00b")).status).toBe(400);
		await dispose?.();
		const cached = middleware((next) =>
			Effect.map(next, HttpServerResponse.setHeader("cache-control", "public, max-age=60")),
		);
		const own = await serve([use("app/routes", cached)])("/hello");
		expect(own.headers.get("cache-control")).toBe("public, max-age=60");
	});

	it("redirects doubled and trailing slashes to the one path, and matches case exactly", async () => {
		const fetch = serve([]);
		const to = async (path: string) => {
			const response = await fetch(path);
			return [response.status, response.headers.get("location")];
		};
		expect(await to("/hello/")).toEqual([308, "/hello"]);
		expect(await to("//hello//?a=1/")).toEqual([308, "/hello?a=1/"]);
		expect(await to("//evil.example/")).toEqual([308, "/evil.example"]);
		expect(await to("/")).toEqual([404, null]);
		expect(await to("/hello")).toEqual([200, null]);
		expect(await to("/Hello")).toEqual([404, null]);
		expect(canonicalUrl("/a/%5Cb/")).toBe("/a/%5Cb");
		expect(canonicalUrl("/\\evil.example/")).toBeUndefined();
	});

	it("answers a logged 500 for a response whose header can't be sent", async () => {
		const named = (name: string) =>
			middleware((next) =>
				Effect.map(next, HttpServerResponse.setHeader("content-disposition", `inline; ${name}`)),
			);
		for (const name of ["a\r\nset-cookie: x=1", "r\u00e9sum\u00e9\u2713.pdf"]) {
			const response = await serve([use("app/routes", named(name))])("/hello");
			expect(response.status).toBe(500);
			expect(response.body).toBe('{"error":"InternalError","message":"Something went wrong"}');
			expect(response.headers.get("content-disposition")).toBeNull();
			expect(response.headers.get("x-content-type-options")).toBe("nosniff");
			await dispose?.();
		}
		expect(logged).toHaveLength(2);
		// Latin-1 is sent as it is.
		const latin = await serve([use("app/routes", named("r\u00e9sum\u00e9.pdf"))])("/hello");
		expect(latin.status).toBe(200);
	});

	it("runs an exported array in order, the first outermost", async () => {
		const fetch = serve([use("app/routes", [trace("a"), trace("b")])]);
		const response = await fetch("/hello");
		expect(response.body).toBe("hello");
		expect(response.headers.get("x-trace")).toBe("a,b");
	});

	it("wraps a folder's routes in its _middleware.ts, inside the outer folders'", async () => {
		const fetch = serve(
			[
				use("app/routes/admin/users", trace("users")),
				use("app/routes", trace("root")),
				use("app/routes/admin", [trace("admin")]),
			],
			[
				hello,
				at("/admin/stats", "app/routes/admin/stats.ts"),
				at("/admin/users/list", "app/routes/admin/users/list.ts"),
				// A sibling whose name starts the same is not in the folder.
				at("/administrators", "app/routes/administrators.ts"),
			],
		);
		expect((await fetch("/hello")).headers.get("x-trace")).toBe("root");
		expect((await fetch("/admin/stats")).headers.get("x-trace")).toBe("root,admin");
		expect((await fetch("/admin/users/list")).headers.get("x-trace")).toBe("root,admin,users");
		expect((await fetch("/administrators")).headers.get("x-trace")).toBe("root");
	});

	it("can answer without calling next, and its failures become responses", async () => {
		const guard = middleware((next) =>
			Effect.gen(function* () {
				const request = yield* HttpServerRequest.HttpServerRequest;
				if (request.headers["x-key"] !== "ok")
					return yield* new Unauthorized({ message: "No key" });
				return yield* next;
			}),
		);
		const fetch = serve([use("app/routes", guard)]);
		expect(await fetch("/hello")).toMatchObject({
			status: 401,
			body: '{"error":"Unauthorized","message":"No key"}',
		});
		expect((await fetch("/hello", { "x-key": "ok" })).body).toBe("hello");
	});

	it("wraps every method of a route in the folders' middleware", async () => {
		const both: ManifestRoute = {
			path: "/admin/both",
			params: [],
			file: "app/routes/admin/both.ts",
			module: {
				default: [
					Endpoint.get({ access: "anyone" }).handle(() => Effect.succeed("got")),
					Endpoint.post({ access: "anyone" }).handle(() => Effect.succeed("posted")),
				],
			},
		};
		const fetch = serve([use("app/routes/admin", trace("admin"))], [both]);
		expect(await fetch("/admin/both")).toMatchObject({ body: "got" });
		expect((await fetch("/admin/both")).headers.get("x-trace")).toBe("admin");
		const app = HttpRouter.toWebHandler(
			httpLayer({ routes: [both], middleware: [] }).pipe(Layer.provide(HttpServer.layerServices)),
			{ disableLogger: true },
		);
		const posted = await app.handler(new Request("http://app.test/admin/both", { method: "POST" }));
		expect(await posted.text()).toBe("posted");
		expect(posted.headers.get("x-trace")).toBeNull();
		const put = await app.handler(new Request("http://app.test/admin/both", { method: "PUT" }));
		expect(put.status).toBe(405);
		expect(put.headers.get("x-trace")).toBeNull();
		await app.dispose();
		// A method the file doesn't handle goes through the folder's middleware too.
		const scoped = HttpRouter.toWebHandler(
			httpLayer({ routes: [both], middleware: [use("app/routes/admin", trace("admin"))] }).pipe(
				Layer.provide(HttpServer.layerServices),
			),
			{ disableLogger: true },
		);
		const refused = await scoped.handler(
			new Request("http://app.test/admin/both?token=abc", { method: "PUT" }),
		);
		expect([refused.status, refused.headers.get("x-trace")]).toEqual([405, "admin"]);
		const missing = await scoped.handler(new Request("http://app.test/nope?token=abc"));
		expect(await missing.text()).toContain('No route for GET /nope"');
		await scoped.dispose();
	});

	it("answers an unknown path with a JSON 404, with middleware installed", async () => {
		const fetch = serve([use("app/routes", trace("a"))]);
		const response = await fetch("/nope");
		expect(response.status).toBe(404);
		expect(JSON.parse(response.body)).toMatchObject({ error: "NotFound" });
	});

	it("sends nosniff and same-origin framing on every response, unless a middleware sets its own", async () => {
		const fetch = serve(
			[
				use(
					"app/routes/embed",
					middleware((next) =>
						Effect.map(next, HttpServerResponse.setHeader("x-frame-options", "DENY")),
					),
				),
			],
			[hello, at("/embed/widget", "app/routes/embed/widget.ts")],
		);
		for (const path of ["/hello", "/nope"]) {
			const { headers } = await fetch(path);
			expect(headers.get("x-content-type-options")).toBe("nosniff");
			expect(headers.get("x-frame-options")).toBe("SAMEORIGIN");
			expect(headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
			expect(headers.get("cross-origin-opener-policy")).toBe("same-origin");
			expect(headers.get("x-permitted-cross-domain-policies")).toBe("none");
			expect(headers.get("strict-transport-security")).toBeNull();
		}
		const secure = await fetch("/hello", { "x-forwarded-proto": "https" });
		expect(secure.headers.get("strict-transport-security")).toBe(
			"max-age=31536000; includeSubDomains",
		);
		expect((await fetch("/embed/widget")).headers.get("x-frame-options")).toBe("DENY");
	});

	it.effect("fails at startup when a file does not export middleware, at any depth", () =>
		Effect.gen(function* () {
			for (const [folder, value] of [
				["app/routes", () => {}],
				["app/routes/admin", [trace("a"), "nope"]],
				["app/routes/admin", []],
			] as const) {
				const error = yield* Layer.build(
					httpLayer({ routes: [], middleware: [use(folder, value)] }).pipe(
						Layer.provide(HttpRouter.layer),
					),
				).pipe(Effect.scoped, Effect.flip);
				expect(error).toMatchObject({
					code: "MIDDLEWARE_EXPORT",
					file: `${folder}/_middleware.ts`,
				});
			}
		}),
	);
});

describe("cors", () => {
	const api = cors({ origins: ["https://admin.test", "https://other.test"], maxAge: "10 minutes" });

	it("answers the preflight and marks the responses for an allowed origin", async () => {
		const app = HttpRouter.toWebHandler(
			httpLayer({ routes: [hello], middleware: [use("app/routes", api)] }).pipe(
				Layer.provide(HttpServer.layerServices),
			),
			{ disableLogger: true, routerConfig },
		);
		dispose = app.dispose;
		const preflight = await app.handler(
			new Request("http://app.test/hello", {
				method: "OPTIONS",
				headers: {
					origin: "https://admin.test",
					"access-control-request-method": "POST",
					"access-control-request-headers": "content-type",
				},
			}),
		);
		expect(preflight.status).toBe(204);
		expect(preflight.headers.get("access-control-allow-origin")).toBe("https://admin.test");
		expect(preflight.headers.get("access-control-allow-headers")).toBe("content-type");
		expect(preflight.headers.get("access-control-max-age")).toBe("600");

		const read = await app.handler(
			new Request("http://app.test/hello", { headers: { origin: "https://admin.test" } }),
		);
		expect(read.headers.get("access-control-allow-origin")).toBe("https://admin.test");
		const stranger = await app.handler(
			new Request("http://app.test/hello", { headers: { origin: "https://evil.test" } }),
		);
		expect(stranger.headers.get("access-control-allow-origin")).toBeNull();
		expect(stranger.headers.get("vary")).toContain("Origin");
	});
});
