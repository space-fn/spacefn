import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServer } from "effect/http";

import { html } from "../src/html.ts";
import { httpLayer, routerConfig } from "../src/http/app.ts";
import { NotFound, ServiceUnavailable } from "../src/http/errors.ts";
import { Endpoint } from "../src/http/route.ts";
import type { ManifestErrorPage, ManifestRoute } from "../src/manifest.ts";
import { captureLogs } from "./logs.ts";
import { serve } from "./serve.ts";

const logged = captureLogs(/boom|Error page/);

const browser = { accept: "text/html,application/xhtml+xml,*/*;q=0.8" };

const route = (path: `/${string}`, endpoint: unknown): ManifestRoute =>
	({
		path,
		params: [],
		file: `app/routes${path}.ts`,
		module: { default: endpoint },
	}) as ManifestRoute;

const routes = [
	route(
		"/boom",
		Endpoint.get({ access: "anyone" }).handle(() => Effect.die(new Error("boom: secret"))),
	),
	route(
		"/missing",
		Endpoint.get({ access: "anyone" }).handle(() =>
			Effect.fail(new NotFound({ message: "No todo" })),
		),
	),
	route(
		"/upstream",
		Endpoint.get({ access: "anyone" }).handle(() =>
			Effect.fail(new ServiceUnavailable({ message: "GitHub is down", retryAfterSeconds: 30 })),
		),
	),
];

const page = (status: 404 | 500 | 503, body: string): ManifestErrorPage => ({
	status,
	file: `app/routes/_${status}.ts`,
	module: {
		default: Endpoint.get({ access: "anyone" }).handle(() =>
			Effect.succeed(html`<h1>${body}</h1>`),
		),
	},
});

const read = async (response: Response) => ({
	status: response.status,
	type: response.headers.get("content-type"),
	body: await response.text(),
});

describe("Error pages", () => {
	it("answers an unmatched or not-found browser GET with the App's _404", async () => {
		await using app = serve({ routes, errorPages: [page(404, "Lost")] });
		for (const path of ["/nowhere", "/missing"]) {
			const answer = await read(await app.fetch(path, { headers: browser }));
			expect(answer.status).toBe(404);
			expect(answer.body).toContain("<h1>Lost</h1>");
		}
		const json = await read(await app.fetch("/missing"));
		expect(json).toMatchObject({ status: 404, type: "application/json" });
	});

	it("falls back to the Kit's page without one", async () => {
		await using app = serve({ routes });
		const answer = await read(await app.fetch("/nowhere", { headers: browser }));
		expect(answer.status).toBe(404);
		expect(answer.type).toContain("text/html");
		expect(answer.body).toContain("Page not found");
	});

	it("words a 503 with the handler's message, else the Kit's", async () => {
		await using app = serve({ routes });
		const json = await app.fetch("/upstream");
		expect(json.status).toBe(503);
		expect(json.headers.get("retry-after")).toBe("30");
		expect(await json.json()).toEqual({ error: "ServiceUnavailable", message: "GitHub is down" });
		const answer = await read(await app.fetch("/upstream", { headers: browser }));
		expect(answer.status).toBe(503);
		expect(answer.body).toContain("GitHub is down");
		expect(new ServiceUnavailable({}).message).toBe("");
	});

	it("answers an unhandled failure with _500, keeping the details out", async () => {
		await using app = serve({ routes, errorPages: [page(500, "Oops")] });
		const answer = await read(await app.fetch("/boom", { headers: browser }));
		expect(answer.status).toBe(500);
		expect(answer.body).toContain("<h1>Oops</h1>");
		expect(answer.body).not.toContain("secret");
		expect(logged.some((line) => line.includes("boom: secret"))).toBe(true);
	});

	it("shows the cause in dev instead of _500", async () => {
		await using app = serve({ routes, dev: true, errorPages: [page(500, "Oops")] });
		const answer = await read(await app.fetch("/boom", { headers: browser }));
		expect(answer.status).toBe(500);
		expect(answer.body).toContain("boom: secret");
		expect(answer.body).not.toContain("<h1>Oops</h1>");
	});

	it("falls back to the Kit's page when the App's fails", async () => {
		const failing: ManifestErrorPage = {
			status: 404,
			file: "app/routes/_404.ts",
			module: {
				default: Endpoint.get({ access: "anyone" }).handle(() =>
					Effect.die(new Error("Error page broke")),
				),
			},
		};
		await using app = serve({ routes, errorPages: [failing] });
		const answer = await read(await app.fetch("/nowhere", { headers: browser }));
		expect(answer.status).toBe(404);
		expect(answer.body).toContain("Page not found");
	});

	it("fails at startup on an Error page that isn't an anyone GET", async () => {
		const bad = {
			status: 404,
			file: "app/routes/_404.ts",
			module: { default: Endpoint.post({ access: "anyone" }).handle(() => Effect.succeed("x")) },
		} as unknown as ManifestErrorPage;
		const app = HttpRouter.toWebHandler(
			httpLayer({ routes: [], middleware: [], errorPages: [bad] }).pipe(
				Layer.provide(HttpServer.layerServices),
			),
			{ disableLogger: true, routerConfig },
		);
		await expect(app.handler(new Request("http://app.test/"))).rejects.toThrow(/Error page/);
		await app.dispose();
	});
});
