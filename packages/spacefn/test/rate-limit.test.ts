import { describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Layer, Option, Schema } from "effect";
import { HttpServerRequest } from "effect/http";
import { TestClock } from "effect/testing";

import { Auth } from "../src/auth/auth.ts";
import { Endpoint } from "../src/http/route.ts";
import {
	addressOverLimit,
	networkOf,
	clientAddress,
	RateLimit,
	RateLimitStore,
	RateLimitStoreError,
} from "../src/services/rate-limit.ts";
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
		}).pipe(Effect.provide(RateLimitStore.memory)),
	);

	it.effect("still limits without a RateLimitStore, and when it fails", () =>
		Effect.gen(function* () {
			const none = tries("no-limiter").pipe(from("203.0.113.1"));
			expect([yield* none, yield* none, yield* none]).toEqual([false, false, true]);
			expect(yield* tries("no-limiter").pipe(from("203.0.113.2"))).toBe(false);

			const broken = tries("broken-limiter").pipe(
				from("203.0.113.1"),
				Effect.provideService(RateLimitStore, {
					hit: (key) => Effect.fail(new RateLimitStoreError({ key })),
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

describe("RateLimit", () => {
	const SignIn = RateLimit.make("sign-in", { key: Schema.String, limit: 2, window: "1 minute" });

	it.effect("allows the limit per window, then fails with a retry delay", () =>
		Effect.gen(function* () {
			yield* SignIn.hit("ada");
			yield* SignIn.hit("ada");
			yield* TestClock.adjust("20 seconds");
			const error = yield* Effect.flip(SignIn.hit("ada"));
			expect(error).toMatchObject({ _tag: "TooManyRequests", retryAfterSeconds: 40 });
			yield* SignIn.hit("bob");

			yield* TestClock.adjust("40 seconds");
			yield* SignIn.hit("ada");
		}).pipe(Effect.provide(RateLimitStore.memory)),
	);

	it.effect("counts each declaration apart, under its name", () =>
		Effect.gen(function* () {
			const keys: string[] = [];
			const Other = RateLimit.make("other", { key: Schema.Number, limit: 1, window: "1 minute" });
			yield* Effect.all([SignIn.hit("ada"), Other.hit(7)]).pipe(
				Effect.provideService(RateLimitStore, {
					hit: (key) => Effect.sync(() => (keys.push(key), { count: 1, resetAt: 0 })),
				}),
			);
			expect(keys).toEqual(["rate:sign-in:ada", "rate:other:7"]);
		}),
	);

	it.effect("refuses a window that isn't above zero and finite", () =>
		Effect.gen(function* () {
			for (const window of [0, -1, Number.NaN, Infinity]) {
				const Bad = RateLimit.make("bad", {
					key: Schema.String,
					limit: 1,
					window: window as never,
				});
				const exit = yield* Effect.exit(Bad.hit("k"));
				expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
				expect(String(Cause.squash((exit as Exit.Failure<never, never>).cause))).toContain(
					"above zero and finite",
				);
			}
			const exit = yield* Effect.exit(RateLimitStore.hit("k", 0));
			expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
		}).pipe(Effect.provide(RateLimitStore.memory)),
	);

	it("answers 429 with Retry-After from a route, keyed by the client address", async () => {
		// One limiter, two clients: the address is the server's, never a header.
		const limiter = Layer.succeedContext(
			Effect.runSync(Effect.scoped(Layer.build(RateLimitStore.memory))),
		);
		const Tries = RateLimit.make("tries", { key: Schema.String, limit: 1, window: "1 hour" });
		const manifest: Parameters<typeof serve>[0] = {
			routes: [
				{
					path: "/sign-in",
					params: [],
					file: "app/routes/sign-in.ts",
					module: {
						default: Endpoint.post({ access: "anyone" }).handle(() =>
							Effect.gen(function* () {
								yield* Tries.hit(yield* clientAddress);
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

describe("RateLimit.guard", () => {
	const Api = RateLimit.make("api", { limit: 1, window: "1 minute" });
	/** Signed in as whoever the `x-user` header names. */
	const users = Layer.succeed(
		Auth,
		Auth.of({
			current: Effect.map(Effect.serviceOption(HttpServerRequest.HttpServerRequest), (request) =>
				Option.flatMap(request, (found) =>
					Option.map(Option.fromUndefinedOr(found.headers["x-user"]), (name) => ({ name })),
				),
			),
			keyOf: (user) => (user as { name: string }).name,
			login: () => Effect.void,
			logout: Effect.void,
			logoutAll: () => Effect.void,
			deleteExpiredSessions: Effect.void,
			can: () => Effect.succeed(true),
			token: () => Effect.succeed(""),
			revokeTokens: () => Effect.void,
			tokens: () => Effect.succeed([]),
			revokeToken: () => Effect.void,
		}),
	);
	const services = Layer.mergeAll(
		users,
		Layer.succeedContext(Effect.runSync(Effect.scoped(Layer.build(RateLimitStore.memory)))),
	);
	const route = (path: `/${string}`) => ({
		path,
		params: [],
		file: `app/routes${path}.ts`,
		module: { default: Endpoint.get({ access: "anyone" }).handle(() => Effect.succeed("ok")) },
	});
	const manifest: Parameters<typeof serve>[0] = {
		routes: [route("/api/a"), route("/api/b"), route("/open")],
		middleware: [
			{
				folder: "app/routes/api",
				file: "app/routes/api/_middleware.ts",
				module: { default: RateLimit.guard(Api) },
			},
		],
	};

	it("counts each client per route, by user id when signed in", async () => {
		const apps = new Map(
			["1.1.1.1", "2.2.2.2"].map((ip) => [ip, serve(manifest, services, ip)] as const),
		);
		const get = (ip: string, path: string, user?: string) =>
			apps
				.get(ip)!
				.fetch(path, user === undefined ? {} : { headers: { "x-user": user } })
				.then((response) => response.status);

		expect([await get("1.1.1.1", "/api/a"), await get("1.1.1.1", "/api/a")]).toEqual([200, 429]);
		// Another route, and another address, count apart; routes outside the folder aren't limited.
		expect(await get("1.1.1.1", "/api/b")).toBe(200);
		expect(await get("2.2.2.2", "/api/a")).toBe(200);
		expect([await get("1.1.1.1", "/open"), await get("1.1.1.1", "/open")]).toEqual([200, 200]);
		// A signed-in user counts by id, from any address, and not with their address.
		expect(await get("1.1.1.1", "/api/a", "ada")).toBe(200);
		expect(await get("2.2.2.2", "/api/a", "ada")).toBe(429);
		for (const app of apps.values()) await app.dispose();
	});
});
