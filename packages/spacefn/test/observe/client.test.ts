import { ConfigProvider, Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServer, HttpServerRequest } from "effect/http";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CLIENT_ERRORS_PATH, clientErrors } from "../../src/observe/client.ts";
import { Observe } from "../../src/observe/resource.ts";
import { RateLimitStore } from "../../src/services/rate-limit.ts";

/** The App's client-errors route alone, its reports forwarded to a stubbed Observe. */
const relay = () => {
	const routes = clientErrors({
		name: "shop",
		resources: [Observe.make("observe", { access: "authenticated" })],
	})!.routes;
	return HttpRouter.toWebHandler(
		routes.pipe(
			Layer.provideMerge(RateLimitStore.memory),
			Layer.provideMerge(
				ConfigProvider.layer(ConfigProvider.fromUnknown({ SPACE_OBSERVE_URL: "http://observe" })),
			),
			Layer.provide(HttpServer.layerServices),
		),
		{
			disableLogger: true,
			middleware: (handle) =>
				Effect.updateService(handle, HttpServerRequest.HttpServerRequest, (request) =>
					request.modify({ remoteAddress: Option.some("203.0.113.7") }),
				),
		},
	);
};

const report = (body: string) =>
	new Request(`http://app.test${CLIENT_ERRORS_PATH}`, { method: "POST", body });

afterEach(() => vi.restoreAllMocks());

describe("the client-errors relay", () => {
	it("refuses a body over its limit without forwarding it", async () => {
		const forwarded = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null));
		const app = relay();
		const huge = JSON.stringify({ message: "x".repeat(100 * 1024) });
		expect((await app.handler(report(huge))).status).toBe(400);
		expect(forwarded).not.toHaveBeenCalled();
		await app.dispose();
	});

	it("forwards a few reports from one address, then refuses the rest", async () => {
		const forwarded = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null));
		const app = relay();
		const statuses: number[] = [];
		for (let i = 0; i < 31; i++)
			statuses.push((await app.handler(report(JSON.stringify({ message: "boom" })))).status);
		expect(statuses.slice(0, 30).every((status) => status === 204)).toBe(true);
		expect(statuses[30]).toBe(429);
		expect(forwarded).toHaveBeenCalledTimes(30);
		await app.dispose();
	});
});
