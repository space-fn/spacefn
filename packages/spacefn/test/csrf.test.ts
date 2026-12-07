import { afterEach, describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServer } from "effect/http";

import { httpLayer } from "../src/http/app.ts";
import { csrf, isSameSite, type CsrfOptions } from "../src/http/csrf.ts";
import { Endpoint } from "../src/http/route.ts";

let dispose: (() => Promise<void>) | undefined;
afterEach(() => dispose?.());

const serve = (options?: CsrfOptions) => {
	const app = HttpRouter.toWebHandler(
		httpLayer({
			routes: [
				{
					path: "/todos",
					params: [],
					file: "app/routes/todos.ts",
					module: {
						default: [
							Endpoint.get({ access: "anyone" }).handle(() => Effect.succeed("list")),
							Endpoint.post({ access: "anyone" }).handle(() => Effect.succeed("created")),
						],
					},
				},
			],
			middleware: [
				{
					folder: "app/routes",
					file: "app/routes/_middleware.ts",
					module: { default: csrf(options) },
				},
			],
		}).pipe(Layer.provide(HttpServer.layerServices)),
		{ disableLogger: true },
	);
	dispose = app.dispose;
	return async (method: string, headers: Record<string, string> = {}) =>
		(await app.handler(new Request("http://app.test/todos", { method, headers }))).status;
};

describe("csrf", () => {
	it("refuses cross-site changes and allows same-site ones", async () => {
		const send = serve();
		expect(await send("POST", { origin: "https://evil.test" })).toBe(403);
		expect(await send("POST", { "sec-fetch-site": "cross-site" })).toBe(403);
		expect(await send("POST", { origin: "http://app.test" })).toBe(200);
		expect(await send("POST", { "sec-fetch-site": "same-origin" })).toBe(200);
		expect(await send("GET", { origin: "https://evil.test" })).toBe(200);
		expect(await send("POST", { origin: "null" })).toBe(403);
	});

	it("matches its own host behind a proxy that ends TLS", async () => {
		const send = serve();
		expect(await send("POST", { origin: "https://app.test" })).toBe(200);
		expect(await send("POST", { origin: "https://app.test.evil.test" })).toBe(403);
	});

	it("lets API clients without browser signals through, unless they carry the session", async () => {
		const send = serve();
		expect(await send("POST")).toBe(200);
		expect(await send("POST", { cookie: "other=abc" })).toBe(200);
		expect(await send("POST", { cookie: "session=abc" })).toBe(403);
		const named = serve({ cookie: "__Host-session" });
		expect(await named("POST", { cookie: "session=abc" })).toBe(200);
		expect(await named("POST", { cookie: "__Host-session=abc" })).toBe(403);
	});

	it("lets a bearer token through from any origin, unless a cookie comes with it", async () => {
		const send = serve({ cookie: "session" });
		const cross = { origin: "https://evil.test", authorization: "Bearer abc" };
		expect(await send("POST", cross)).toBe(200);
		expect(await send("POST", { ...cross, cookie: "session=abc" })).toBe(403);
		expect(await send("POST", { ...cross, authorization: "Basic abc" })).toBe(403);
	});

	it("accepts extra origins", async () => {
		expect(
			await serve({ origins: ["https://admin.test"] })("POST", { origin: "https://admin.test" }),
		).toBe(200);
	});
});

describe("isSameSite", () => {
	it("prefers Origin over Sec-Fetch-Site", () => {
		expect(
			isSameSite({ origin: "https://a.test", secFetchSite: "same-origin" }, "https://b.test", []),
		).toBe(false);
		expect(isSameSite({ secFetchSite: "none" }, "https://b.test", [])).toBe(true);
	});

	it("matches the own host behind a TLS proxy, but not a downgraded origin", () => {
		expect(isSameSite({ origin: "https://b.test" }, "http://b.test", [])).toBe(true);
		expect(isSameSite({ origin: "http://b.test" }, "https://b.test", [])).toBe(false);
		expect(isSameSite({ origin: "http://b.test" }, "https://b.test", ["http://b.test"])).toBe(true);
	});
});
