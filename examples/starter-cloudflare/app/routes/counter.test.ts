import { Layer } from "effect";
import { memoryServices, testApp, testDb, testEnv } from "spacefn/testing";
import { describe, expect, it } from "vitest";

import { Greeting } from "#infra/env.ts";
import MainDb from "#space/db/main.ts";
import { manifest } from "#space/manifest.ts";

const app = () =>
	testApp(
		manifest,
		Layer.mergeAll(testDb(MainDb), memoryServices, Greeting.layer.pipe(Layer.provide(testEnv({})))),
	);

// An Effect UI page: rendered on the server, with the state the browser hydrates from.
describe("counter", () => {
	it("renders the page with its state and the browser entry", async () => {
		await using page = app();
		const response = await page.fetch("/counter");
		expect(response.status).toBe(200);
		const body = await response.text();
		expect(body).toContain("<h1>Counter</h1>");
		expect(body).toContain('id="space-state"');
		expect(body).toContain(".space/ui/client.ts");
	});
});
