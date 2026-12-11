import { describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Fiber, Metric } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { App } from "../src/apps.ts";
import { Http, type SpaceManifest } from "../src/index.ts";
import { BREAKER_STATE, breakerState } from "../src/services/http.ts";
import { memoryPlatform, testApp } from "../src/testing/index.ts";

const manifest: SpaceManifest = { name: "web", routes: [], middleware: [], resources: [], db: [] };
const entry = App.entry({ ...manifest, capabilities: memoryPlatform });

const charge = Effect.gen(function* () {
	const client = yield* HttpClient.HttpClient;
	const response = yield* client.post("https://api.stripe.com/v1/charges", {
		body: undefined,
	});
	return { status: response.status, body: yield* response.json };
});

describe("Http.fake", () => {
	it.effect("answers the App's requests and records them", () =>
		Effect.gen(function* () {
			const app = yield* testApp(entry, {
				http: Http.fake({
					"api.stripe.com/v1/charges*": Http.json({ id: "ch_1" }, { status: 201 }),
				}),
			});
			expect(yield* app.run(charge)).toEqual({ status: 201, body: { id: "ch_1" } });
			app.http.assertSent(
				(request) => request.method === "POST" && request.url.pathname === "/v1/charges",
			);
			expect(() => app.http.assertSent((request) => request.method === "GET")).toThrow(
				/No request sent matches/,
			);
		}),
	);

	it.effect("matches a method when the pattern names one", () =>
		Effect.gen(function* () {
			const app = yield* testApp(entry, {
				http: Http.fake({
					"GET api.stripe.com/*": Http.status(404),
					"POST api.stripe.com/*": Http.json({ ok: true }),
				}),
			});
			expect((yield* app.run(charge)).status).toBe(200);
		}),
	);

	it.effect("fails the test on a request no fake matches", () =>
		Effect.gen(function* () {
			const app = yield* testApp(entry, { http: Http.fake({ "example.com/*": Http.text("hi") }) });
			const exit = yield* Effect.exit(app.run(charge));
			expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
			expect(String(Cause.squash((exit as Exit.Failure<unknown, unknown>).cause))).toMatch(
				/No fake answers POST api.stripe.com\/v1\/charges/,
			);
		}),
	);

	it.effect("fails a stray request of a test that names no fake", () =>
		Effect.gen(function* () {
			const app = yield* testApp(entry);
			const exit = yield* Effect.exit(app.run(charge));
			expect(String(Cause.squash((exit as Exit.Failure<unknown, unknown>).cause))).toMatch(
				/No fake answers POST api.stripe.com\/v1\/charges/,
			);
			expect(app.http.sent()).toHaveLength(1);
		}),
	);

	it.effect("sends for real, and records it, with Http.real", () =>
		Effect.gen(function* () {
			const original = globalThis.fetch;
			globalThis.fetch = (async () => Response.json({ id: "real" })) as unknown as typeof fetch;
			try {
				const app = yield* testApp(entry, { http: Http.real() });
				expect(yield* app.run(charge)).toEqual({ status: 200, body: { id: "real" } });
				app.http.assertSent((request) => request.url.host === "api.stripe.com");
			} finally {
				globalThis.fetch = original;
			}
		}),
	);
});

describe("Http.client", () => {
	it.effect("sends a request again after a 503 when retries are on", () =>
		Effect.gen(function* () {
			const answering = (statuses: number[]) => {
				let calls = 0;
				const layer = Effect.provideService(
					HttpClient.HttpClient,
					HttpClient.make((request) =>
						Effect.sync(() =>
							HttpClientResponse.fromWeb(
								request,
								new Response(null, { status: statuses[calls++] ?? 200 }),
							),
						),
					),
				);
				return { layer, calls: () => calls };
			};
			const get = (options: Parameters<typeof Http.client>[0], statuses: number[]) =>
				Effect.gen(function* () {
					const upstream = answering(statuses);
					const fiber = yield* Effect.gen(function* () {
						const client = yield* Http.client(options);
						return (yield* client.get("https://api.test/")).status;
					}).pipe(Effect.scoped, upstream.layer, Effect.forkChild);
					yield* TestClock.adjust("10 seconds");
					return [yield* Fiber.join(fiber), upstream.calls()];
				});
			expect(yield* get({}, [503, 503])).toEqual([503, 1]);
			expect(yield* get({ retries: 2 }, [503, 503])).toEqual([200, 3]);
			expect(yield* get({ retries: 1 }, [503, 503])).toEqual([503, 2]);
		}),
	);

	it.effect("opens the circuit after the failures in a row, and probes after reset", () =>
		Effect.gen(function* () {
			const fake = Http.fake({ "down.test/*": Http.status(503), "up.test/*": Http.text("ok") });
			const app = yield* testApp(entry, { http: fake });
			yield* app.run(
				Effect.gen(function* () {
					const client = yield* Http.client({ breaker: { failures: 2, reset: "30 seconds" } });
					const get = (url: string) => Effect.exit(client.get(url));
					yield* get("https://down.test/a");
					yield* get("https://down.test/a");
					expect(fake.sent()).toHaveLength(2);
					const open = yield* get("https://down.test/a");
					expect(Exit.isFailure(open)).toBe(true);
					expect(fake.sent()).toHaveLength(2);
					const gauge = Metric.withAttributes(breakerState, { host: "down.test" });
					expect((yield* Metric.value(gauge)).value).toBe(BREAKER_STATE.Open);
					// Another host has its own circuit.
					expect(Exit.isSuccess(yield* get("https://up.test/"))).toBe(true);

					yield* TestClock.adjust("31 seconds");
					yield* get("https://down.test/a");
					expect(fake.sent()).toHaveLength(4);
				}).pipe(Effect.scoped),
			);
		}),
	);

	it.effect("gives up on a host that never answers, unless the timeout is off", () =>
		Effect.gen(function* () {
			const silent = Effect.provideService(
				HttpClient.HttpClient,
				HttpClient.make(() => Effect.never),
			);
			const waited = (options: Parameters<typeof Http.client>[0], wait: string) =>
				Effect.gen(function* () {
					const client = yield* Http.client(options);
					const fiber = yield* Effect.forkChild(Effect.exit(client.get("https://slow.test/")));
					yield* TestClock.adjust(wait as "1 second");
					return fiber.pollUnsafe();
				}).pipe(Effect.scoped, silent);

			expect(yield* waited({}, "29 seconds")).toBeUndefined();
			const timedOut = yield* waited({}, "31 seconds");
			expect(timedOut && Exit.isSuccess(timedOut) && Exit.isFailure(timedOut.value)).toBe(true);
			expect(yield* waited({ timeout: "2 seconds" }, "3 seconds")).toBeDefined();
			expect(yield* waited({ timeout: false }, "1 hour")).toBeUndefined();
		}),
	);
});
