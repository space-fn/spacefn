import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { app, clientAddress, Endpoint, resources, type SpaceManifest } from "spacefn";
import { database } from "spacefn/internal/runtime";

import { bunApp, platform } from "../../src/bun/app.ts";
import { captureLogs, REQUEST_LOG } from "../logs.ts";
import { dir } from "./helpers.ts";

const logs = captureLogs(REQUEST_LOG, /"level":"error"/);
process.env.SPACE_DATA_DIR = `${dir}/app`;

const empty = { name: "t", middleware: [], resources: [], db: [] } as const;

/** The manifest run as the scaffolded app/entry.ts runs it. */
const run = (manifest: SpaceManifest) =>
	bunApp(app(manifest, { services: [platform(manifest), resources(manifest)] }));

class CfDb extends database<CfDb, {}>()({ name: "cf", migrations: [], queries: {} }) {}

describe("app", () => {
	it("answers requests and passes the client address on", async () => {
		const handle = run({
			...empty,
			routes: [
				{
					path: "/ip",
					params: [],
					file: "app/routes/ip.ts",
					module: {
						default: Endpoint.get({ access: "anyone" }).handle(() =>
							Effect.map(clientAddress, (ip) => ({ ip })),
						),
					},
				},
			],
		} satisfies SpaceManifest);
		const response = await handle.fetch(new Request("http://app/ip"), "10.0.0.7");
		expect(await response.json()).toEqual({ ip: "10.0.0.7" });
		await handle.dispose();
	});

	it("answers 500 when the app can't start, and says why", async () => {
		const handle = run({
			...empty,
			routes: [],
			db: [{ name: "cf", driver: "d1", binding: "DB_CF", module: { default: CfDb } }],
		} satisfies SpaceManifest);
		expect((await handle.fetch(new Request("http://app/"))).status).toBe(500);
		// Deployed, the failure is one JSON line at error.
		const failure = JSON.parse(logs.find((line) => line.includes('"level":"error"'))!);
		expect(failure.message).toContain("Unhandled error in a request");
		expect(failure.message).toContain("only runs on Cloudflare");
		await handle.dispose().catch(() => {});
	});
});
