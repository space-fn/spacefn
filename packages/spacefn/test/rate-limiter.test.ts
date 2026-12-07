import { describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Layer, Option } from "effect";
import { HttpServerRequest } from "effect/http";
import { TestClock } from "effect/testing";

import { Endpoint } from "../src/http/route.ts";
import {
	addressOverLimit,
	networkOf,
	clientAddress,
	rateLimit,
	RateLimiter,
	RateLimiterError,
} from "../src/services/rate-limiter.ts";
import { serve } from "./serve.ts";

describe("addressOverLimit", () => {
	const from = (address: string) =>
		Effect.provideService(HttpServerRequest.HttpServerRequest, {
			remoteAddress: Option.some(address),
		} as HttpServerRequest.HttpServerRequest);
	const tries = (action: string) => addressOverLimit(action, { limit: 2, window: "1 minute" });

	it.effect("counts the addresses of one IPv6 /64 together", () =>
		Effect.gen(function* () {
			expect(yield* tries("v6").pipe(from("2001:db8:1:2::1"))).toBe(false);
			expect(yield* tries("v6").pipe(from("2001:db8:1:2::2"))).toBe(false);
			expect(yield* tries("v6").pipe(from("2001:db8:1:2:ffff::3"))).toBe(true);
			expect(yield* tries("v6").pipe(from("2001:db8:1:3::1"))).toBe(false);
		}).pipe(Effect.provide(RateLimiter.memory)),
	);

	it.effect("still limits without a RateLimiter, and when it fails", () =>
		Effect.gen(function* () {
			const none = tries("no-limiter").pipe(from("203.0.113.1"));
			expect([yield* none, yield* none, yield* none]).toEqual([false, false, true]);
			expect(yield* tries("no-limiter").pipe(from("203.0.113.2"))).toBe(false);

			const broken = tries("broken-limiter").pipe(
				from("203.0.113.1"),
				Effect.provideService(RateLimiter, {
					hit: (key) => Effect.fail(new RateLimiterError({ key })),
				}),
			);
			expect([yield* broken, yield* broken, yield* broken]).toEqual([false, false, true]);
		}),
	);
});

describe("networkOf", () => {
	it("counts an IPv6 address by its /64 and leaves the rest alone", () => {
		expect(networkOf("203.0.113.7")).toBe("203.0.113.7");
		expect(networkOf("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:1:2::/64");
		expect(networkOf("2001:0DB8:0001:0002::1")).toBe("2001:db8:1:2::/64");
		expect(networkOf("2001:db8::1")).toBe("2001:db8:0:0::/64");
		expect(networkOf("[2001:db8:1:2::5]")).toBe("2001:db8:1:2::/64");
		expect(networkOf("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
		expect(networkOf("::1")).toBe("0:0:0:0::/64");
		expect(networkOf("::ffff:203.0.113.7")).toBe("203.0.113.7");
		expect(networkOf("unknown")).toBe("unknown");
		expect(networkOf("not:an:address")).toBe("not:an:address");
	});
});

describe("rateLimit", () => {
	it.effect("allows the limit per window, then fails with a retry delay", () =>
		Effect.gen(function* () {
			const signIn = rateLimit("sign-in:ada", { limit: 2, window: "1 minute" });
			yield* signIn;
			yield* signIn;
			yield* TestClock.adjust("20 seconds");
			const error = yield* Effect.flip(signIn);
			expect(error).toMatchObject({ _tag: "TooManyRequests", retryAfterSeconds: 40 });
			yield* rateLimit("sign-in:bob", { limit: 2, window: "1 minute" });

			yield* TestClock.adjust("40 seconds");
			yield* signIn;
		}).pipe(Effect.provide(RateLimiter.memory)),
	);

	it.effect("refuses a window that isn't above zero and finite", () =>
		Effect.gen(function* () {
			for (const window of [0, -1, Number.NaN, Infinity]) {
				const exit = yield* Effect.exit(rateLimit("k", { limit: 1, window }));
				expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
				expect(String(Cause.squash((exit as Exit.Failure<never, never>).cause))).toContain(
					"above zero and finite",
				);
			}
			const exit = yield* Effect.exit(RateLimiter.hit("k", 0));
			expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
		}).pipe(Effect.provide(RateLimiter.memory)),
	);

	it("answers 429 with Retry-After from a route, keyed by the client address", async () => {
		// One limiter, two clients: the address is the server's, never a header.
		const limiter = Layer.succeedContext(
			Effect.runSync(Effect.scoped(Layer.build(RateLimiter.memory))),
		);
		const manifest: Parameters<typeof serve>[0] = {
			routes: [
				{
					path: "/sign-in",
					params: [],
					file: "app/routes/sign-in.ts",
					module: {
						default: Endpoint.post({ access: "anyone" }).handle(() =>
							Effect.gen(function* () {
								yield* rateLimit(`sign-in:${yield* clientAddress}`, {
									limit: 1,
									window: "1 hour",
								});
								return "ok";
							}),
						),
					},
				},
			],
		};
		const apps = new Map(
			["1.1.1.1", "2.2.2.2"].map((ip) => [ip, serve(manifest, limiter, ip)] as const),
		);
		const from = (ip: string) =>
			apps.get(ip)!.fetch("/sign-in", {
				method: "POST",
				headers: { "cf-connecting-ip": "9.9.9.9" },
			});
		expect((await from("1.1.1.1")).status).toBe(200);
		const limited = await from("1.1.1.1");
		expect([limited.status, limited.headers.get("retry-after")]).toEqual([429, "3600"]);
		expect((await from("2.2.2.2")).status).toBe(200);
		for (const app of apps.values()) await app.dispose();
	});
});
