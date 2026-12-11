import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Option, Redacted } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { Auth } from "../../src/auth/auth.ts";
import { Role } from "../../src/auth/role.ts";
import { Env } from "../../src/env.ts";
import { Observe } from "../../src/observe/resource.ts";
import {
	backTo,
	digest,
	mayReport,
	mayView,
	readToken,
	signIn,
	signOut,
} from "../../src/observe/runtime.ts";
import { ObserveRuntime } from "../../src/observe/service.ts";
import { INFRA } from "../../src/resource.ts";
import { RateLimitStore } from "../../src/services/rate-limit.ts";

const withToken = Observe.make("observe", { token: Env.secret("OBSERVE_TOKEN") });
const withAccess = Observe.make("observe", { access: "authenticated" });

const run = <A, E>(
	effect: Effect.Effect<A, E, ObserveRuntime | HttpServerRequest.HttpServerRequest>,
	options: { observe?: Observe; token?: string; dev?: boolean; headers?: Record<string, string> },
) => {
	const observe = options.observe ?? withToken;
	return effect.pipe(
		Effect.provideService(ObserveRuntime, {
			info: observe[INFRA],
			access: observe.access,
			connection: undefined as never,
			store: undefined as never,
			token: options.token === undefined ? undefined : Redacted.make(options.token),
			dev: options.dev ?? false,
			platform: "bun",
		}),
		Effect.provideService(
			HttpServerRequest.HttpServerRequest,
			HttpServerRequest.fromWeb(
				new Request("http://observe.test/v1/traces", { headers: options.headers ?? {} }),
			),
		),
	);
};

describe("Observe's token at boot", () => {
	const read = (dev: boolean, env: Record<string, string>) =>
		readToken({ name: "observe", dev } as never, withToken[INFRA]).pipe(
			Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))),
		);

	it.effect("fails with ENV_INVALID naming the variable outside dev when it is missing", () =>
		Effect.gen(function* () {
			for (const env of [{}, { OBSERVE_TOKEN: "" }]) {
				const error = yield* Effect.flip(read(false, env));
				expect(error.code).toBe("ENV_INVALID");
				expect(error.message).toContain("OBSERVE_TOKEN");
			}
			const token = yield* read(false, { OBSERVE_TOKEN: "secret" });
			expect(token && Redacted.value(token)).toBe("secret");
		}),
	);

	it.effect("boots without it in dev", () =>
		Effect.gen(function* () {
			expect(yield* read(true, {})).toBeUndefined();
		}),
	);
});

describe("Observe's gate", () => {
	it.effect("takes telemetry with the token as a bearer, and without a token only in dev", () =>
		Effect.gen(function* () {
			const bearer = (value: string) => ({ authorization: `Bearer ${value}` });
			expect(yield* run(mayReport, { token: "secret", headers: bearer("secret") })).toBe(true);
			expect(yield* run(mayReport, { token: "secret", headers: bearer("secreT") })).toBe(false);
			expect(yield* run(mayReport, { token: "secret" })).toBe(false);
			expect(yield* run(mayReport, { observe: withAccess })).toBe(false);
			expect(yield* run(mayReport, { observe: withAccess, dev: true })).toBe(true);
		}),
	);

	it.effect("opens the dashboard with the cookie from signing in, until it expires", () =>
		Effect.gen(function* () {
			const signedIn = yield* run(signIn({ token: "secret" }), { token: "secret" });
			const setCookie = HttpServerResponse.toWeb(signedIn).headers.get("set-cookie")!;
			expect(setCookie).toContain("; Secure");
			const cookie = setCookie.split(";")[0]!;
			expect(yield* run(mayView, { token: "secret", headers: { cookie } })).toBe("yes");
			// A new token ends the sign-in; the token's digest is no cookie.
			expect(yield* run(mayView, { token: "other", headers: { cookie } })).toBe("signin");
			const digested = `space_observe=${yield* Effect.promise(() => digest("secret"))}`;
			expect(yield* run(mayView, { token: "secret", headers: { cookie: digested } })).toBe(
				"signin",
			);
			yield* TestClock.adjust("31 days");
			expect(yield* run(mayView, { token: "secret", headers: { cookie } })).toBe("signin");
		}),
	);

	it.effect("opens the dashboard to signed-in users its access Check allows", () =>
		Effect.gen(function* () {
			const admins = Observe.make("observe", { access: Role.has("admin") });
			const as = (user: object | undefined) =>
				run(mayView, { observe: admins }).pipe(
					Effect.provideService(Auth, {
						current: Effect.succeed(Option.fromNullishOr(user)),
					} as never),
				);
			expect(yield* as({ id: 1, roles: ["admin"] })).toBe("yes");
			expect(yield* as({ id: 2, roles: [] })).toBe("no");
			expect(yield* as(undefined)).toBe("signin");
		}),
	);

	it.effect("signs out by clearing the cookie", () =>
		Effect.gen(function* () {
			const response = HttpServerResponse.toWeb(yield* run(signOut, { token: "secret" }));
			expect(response.status).toBe(303);
			expect(response.headers.get("location")).toBe("/login");
			expect(response.headers.get("set-cookie")).toBe(
				"space_observe=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0; Secure",
			);
		}),
	);

	it.effect("signs in with the right token only, and goes back to this site only", () =>
		Effect.gen(function* () {
			const right = yield* run(signIn({ token: "secret", to: "/logs" }), { token: "secret" });
			expect(right.headers.location).toBe("/logs");
			expect(right.headers["set-cookie"]).toContain("space_observe=");
			const wrong = yield* run(signIn({ token: "nope", to: "/logs" }), { token: "secret" });
			expect(wrong.headers.location).toBe("/login?wrong=1&to=%2Flogs");
			expect(HttpServerResponse.isHttpServerResponse(wrong)).toBe(true);
			// A browser drops a tab or line break from a URL: "/\t/evil.test" is "//evil.test".
			for (const to of [
				"//evil.test",
				"/\\evil.test",
				"https://evil.test",
				"",
				"/\t/evil.test",
				"/\n/evil.test",
			])
				expect(backTo(to)).toBe("/");
			expect(backTo("/exceptions?app=shops")).toBe("/exceptions?app=shops");
		}),
	);
});

describe("Observe's sign-in", () => {
	it.effect("stops guessing the token after a few tries from one address", () =>
		Effect.gen(function* () {
			const statuses: number[] = [];
			for (let i = 0; i < 11; i++)
				statuses.push((yield* run(signIn({ token: "nope" }), { token: "secret" })).status);
			expect(statuses.slice(0, 10).every((status) => status === 303)).toBe(true);
			expect(statuses[10]).toBe(429);
			// Even the right token waits.
			expect((yield* run(signIn({ token: "secret" }), { token: "secret" })).status).toBe(429);
		}).pipe(Effect.provide(RateLimitStore.memory)),
	);
});

describe("Observe.make", () => {
	it("takes a token beside access, so Apps can still report", () => {
		const both = Observe.make("observe", {
			access: "authenticated",
			token: Env.secret("OBSERVE_TOKEN"),
		});
		expect(both[INFRA].access).toBe(true);
		expect(both[INFRA].token?.name).toBe("OBSERVE_TOKEN");
	});
});
