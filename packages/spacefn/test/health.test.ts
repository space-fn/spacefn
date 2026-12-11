import { afterEach, describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServer } from "effect/http";

import { httpLayer } from "../src/http/app.ts";
import { Unauthorized } from "../src/http/errors.ts";
import { healthRoute } from "../src/http/health.ts";
import { middleware } from "../src/http/middleware.ts";
import type { ManifestMiddleware } from "../src/manifest.ts";

let dispose: (() => Promise<void>) | undefined;
afterEach(() => dispose?.());

const handler = (layer: Layer.Layer<never, unknown, HttpRouter.HttpRouter>) => {
	const app = HttpRouter.toWebHandler(layer.pipe(Layer.provide(HttpServer.layerServices)), {
		disableLogger: true,
	});
	dispose = app.dispose;
	return async (path: string) => {
		const response = await app.handler(new Request(`http://app.test${path}`));
		return { status: response.status, body: await response.json() };
	};
};

describe("GET /up", () => {
	it("answers 200 past a root middleware that refuses everything else", async () => {
		const refuse = {
			folder: "app/routes",
			file: "app/routes/_middleware.ts",
			module: { default: middleware(() => Effect.fail(new Unauthorized({}))) },
		} as unknown as ManifestMiddleware;
		const fetch = handler(httpLayer({ routes: [], middleware: [refuse] }));
		expect(await fetch("/up")).toEqual({ status: 200, body: { status: "up" } });
		expect(await fetch("/up?deep")).toEqual({ status: 200, body: { status: "up" } });
		expect((await fetch("/elsewhere")).status).toBe(401);
	});

	it("pings the Resources once for ?deep requests that come close together", async () => {
		let pinged = 0;
		const fetch = handler(
			Layer.effectDiscard(
				healthRoute([{ key: "database:main", ping: Effect.sync(() => pinged++) }], {
					names: true,
				}),
			),
		);
		const answers = await Promise.all(Array.from({ length: 20 }, () => fetch("/up?deep")));
		answers.push(await fetch("/up?deep"));
		for (const answer of answers)
			expect(answer).toEqual({
				status: 200,
				body: { status: "up", checks: { "database:main": "up" } },
			});
		expect(pinged).toBe(1);
	});

	const pings = [
		{ key: "database:main", ping: Effect.void },
		{ key: "bucket:uploads", ping: Effect.fail("unreachable") },
	];

	it("answers 503 with ?deep when a Resource doesn't answer, without naming it", async () => {
		const fetch = handler(Layer.effectDiscard(healthRoute(pings)));
		expect(await fetch("/up")).toEqual({ status: 200, body: { status: "up" } });
		expect(await fetch("/up?deep")).toEqual({ status: 503, body: { status: "down" } });
	});

	it("names each Resource's status under space dev", async () => {
		const fetch = handler(Layer.effectDiscard(healthRoute(pings, { names: true })));
		expect(await fetch("/up?deep")).toEqual({
			status: 503,
			body: { status: "down", checks: { "database:main": "up", "bucket:uploads": "down" } },
		});
	});
});
