import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { testApp } from "spacefn/testing";

import { Web } from "#infra/app.ts";

// An Effect UI page: rendered on the server, with the state the browser hydrates from.
describe("counter", () => {
	it.effect("renders the page with its state and the browser entry", () =>
		Effect.gen(function* () {
			const app = yield* testApp(Web);
			const response = yield* app.fetch("/counter");
			expect(response.status).toBe(200);
			const body = yield* Effect.promise(() => response.text());
			expect(body).toContain("<h1>Counter</h1>");
			expect(body).toContain('id="space-state"');
			expect(body).toContain(".space/ui/client.ts");
		}),
	);
});
