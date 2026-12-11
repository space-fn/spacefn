import { inspect } from "node:util";

import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Layer, Redacted, Schema } from "effect";

import { Env, envExample } from "../src/env.ts";
import { INFRA } from "../src/resource.ts";

const Greeting = Env.string("GREETING", { default: "hello" });
const MaxItems = Env.int("MAX_ITEMS", { default: 10 });
const Verbose = Env.boolean("VERBOSE", { default: false });
const ApiKey = Env.secret("API_KEY");
const WebhookUrl = Env.url("WEBHOOK_URL", { optional: true });
const Region = Env.schema("REGION", Schema.Literals(["eu", "us"]), { default: "eu" });

const AppEnv = Env.layer(Greeting, MaxItems, Verbose, ApiKey, WebhookUrl, Region);

const withValues = (values: Record<string, unknown>) =>
	Layer.provide(AppEnv, ConfigProvider.layer(ConfigProvider.fromUnknown(values)));

describe("Env", () => {
	it.effect("lists every variable in .env.example, with its default", () =>
		Effect.gen(function* () {
			expect(yield* envExample([Greeting, MaxItems, Verbose, ApiKey, WebhookUrl, Region])).toBe(
				[
					"# Made by space from config/: declare variables there, not here.",
					"GREETING=hello",
					"MAX_ITEMS=10",
					"VERBOSE=false",
					"API_KEY= # secret",
					"# WEBHOOK_URL= # optional",
					"REGION=eu",
					"",
				].join("\n"),
			);
		}),
	);

	it.effect("reads values and applies defaults", () =>
		Effect.gen(function* () {
			expect(yield* Greeting).toBe("hello");
			expect(yield* MaxItems).toBe(25);
			expect(yield* Verbose).toBe(true);
			expect(yield* WebhookUrl).toBeUndefined();
			expect(yield* Region).toBe("us");
			expect(Redacted.value(yield* ApiKey)).toBe("k3y");
		}).pipe(
			Effect.provide(
				withValues({ MAX_ITEMS: "25", VERBOSE: "true", API_KEY: "k3y", REGION: "us" }),
			),
		),
	);

	it.effect("keeps secrets out of logs", () =>
		Effect.gen(function* () {
			const key = yield* ApiKey;
			expect(inspect(key)).not.toContain("k3y");
			expect(JSON.stringify(key)).not.toContain("k3y");
		}).pipe(Effect.provide(withValues({ API_KEY: "k3y" }))),
	);

	it.effect("parses an optional value when present", () =>
		Effect.gen(function* () {
			expect((yield* WebhookUrl)?.hostname).toBe("example.com");
		}).pipe(Effect.provide(withValues({ API_KEY: "k", WEBHOOK_URL: "https://example.com/hook" }))),
	);

	it.effect("fails with a SpaceError naming the missing variable", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(Layer.build(withValues({})));
			expect(error).toMatchObject({
				_tag: "SpaceError",
				code: "ENV_INVALID",
				file: ".env",
			});
			expect(error.message).toContain("API_KEY");
		}).pipe(Effect.scoped),
	);

	it.effect("names every missing or invalid variable in one error", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(Layer.build(withValues({ MAX_ITEMS: "lots" })));
			expect(error.message.split("\n")[0]).toBe(
				"Missing or invalid environment variables: MAX_ITEMS, API_KEY",
			);
		}).pipe(Effect.scoped),
	);

	it.effect("fails on a value that does not parse", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(
				Layer.build(withValues({ API_KEY: "k", MAX_ITEMS: "lots" })),
			);
			expect(error.message).toContain("MAX_ITEMS");
		}).pipe(Effect.scoped),
	);

	it("is a Resource that says whether it is a secret", () => {
		expect(Greeting[INFRA]).toMatchObject({ kind: "env", name: "GREETING", secret: false });
		expect(ApiKey[INFRA]).toMatchObject({ kind: "env", name: "API_KEY", secret: true });
	});
});
