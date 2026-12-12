import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Layer } from "effect";

import { configProvider } from "../../src/cloudflare/runtime.ts";
import { Env } from "../../src/index.ts";

const Greeting = Env.string("GREETING");

describe("spacefn/cloudflare/runtime", () => {
	it.effect("gives a Durable Object the Worker's vars, so Env Resources resolve", () =>
		Effect.gen(function* () {
			const greeting = yield* Greeting;
			expect(greeting).toBe("hi");
		}).pipe(
			Effect.provide(
				Greeting.layer.pipe(
					Layer.provide(
						ConfigProvider.layer(configProvider({ GREETING: "hi", DO_ROOM: { binding: true } })),
					),
				),
			),
		),
	);
});
