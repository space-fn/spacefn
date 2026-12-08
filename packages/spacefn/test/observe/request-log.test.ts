import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { app, Endpoint, resources, type SpaceManifest } from "spacefn";

import { nodeApp, platform } from "../../src/node/app.ts";
import { Observe } from "../../src/observe/resource.ts";
import { decodeMetrics, receive } from "../../src/observe/runtime.ts";
import { ObserveRuntime } from "../../src/observe/service.ts";
import { INFRA } from "../../src/resource.ts";
import { captureLogs, REQUEST_LOG } from "../logs.ts";
import { dir } from "../node/helpers.ts";

const logged = captureLogs(REQUEST_LOG);
process.env.SPACE_DATA_DIR = `${dir}/observe-request-log`;

const observe = Observe.make("observe", { access: "authenticated" });
const runtime = Layer.succeed(ObserveRuntime, {
	info: observe[INFRA],
	access: observe.access,
	connection: undefined as never,
	store: { write: () => Effect.void } as never,
	token: undefined,
	dev: true,
	platform: "node",
});

const route = (path: string, handler: unknown) => ({
	path,
	params: [],
	file: `app/routes${path}.ts`,
	module: { default: handler },
});

const manifest = {
	name: "observe",
	middleware: [],
	resources: [],
	db: [],
	routes: [
		route(
			"/v1/metrics",
			Endpoint.post({ access: "anyone" }).handle(() =>
				receive(decodeMetrics, (metrics) => ({ metrics })),
			),
		),
		route(
			"/hello",
			Endpoint.get({ access: "anyone" }).handle(() => Effect.succeed({ ok: true })),
		),
	],
} as unknown as SpaceManifest;

const post = (body: string) =>
	new Request("http://observe/v1/metrics", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body,
	});

describe("Observe's request log", () => {
	it("leaves out the batches it takes, and keeps refused ones and other requests", async () => {
		const handle = nodeApp(
			app(manifest, { services: [platform(manifest), resources(manifest), runtime] as never }),
		);
		expect((await handle.fetch(post(JSON.stringify({ resourceMetrics: [] })))).status).toBe(200);
		expect(logged).toEqual([]);
		expect((await handle.fetch(post("not json"))).status).not.toBe(200);
		expect((await handle.fetch(new Request("http://observe/hello"))).status).toBe(200);
		expect(logged).toHaveLength(2);
		await handle.dispose();
	});
});
