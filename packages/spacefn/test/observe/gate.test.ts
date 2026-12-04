import { describe, expect, it } from "@effect/vitest";
import { Effect, Redacted } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

import { Env } from "../../src/env.ts";
import { Observe } from "../../src/observe/resource.ts";
import { backTo, digest, mayReport, mayView, signIn } from "../../src/observe/runtime.ts";
import { ObserveRuntime } from "../../src/observe/service.ts";
import { INFRA } from "../../src/resource.ts";

const withToken = Observe.make({ token: Env.secret("OBSERVE_TOKEN") });
const withAccess = Observe.make({ access: () => true });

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
			platform: "node",
		}),
		Effect.provideService(
			HttpServerRequest.HttpServerRequest,
			HttpServerRequest.fromWeb(
				new Request("http://observe.test/v1/traces", { headers: options.headers ?? {} }),
			),
		),
	);
};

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

	it.effect("opens the dashboard with the token's cookie", () =>
		Effect.gen(function* () {
			const cookie = `space_observe=${yield* Effect.promise(() => digest("secret"))}`;
			expect(yield* run(mayView, { token: "secret", headers: { cookie } })).toBe("yes");
			const wrong = `space_observe=${yield* Effect.promise(() => digest("other"))}`;
			expect(yield* run(mayView, { token: "secret", headers: { cookie: wrong } })).toBe("signin");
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
			for (const to of ["//evil.test", "/\\evil.test", "https://evil.test", ""])
				expect(backTo(to)).toBe("/");
			expect(backTo("/exceptions?app=shops")).toBe("/exceptions?app=shops");
		}),
	);
});

describe("Observe.make", () => {
	it("takes a token beside access, so Apps can still report", () => {
		const both = Observe.make({ access: () => true, token: Env.secret("OBSERVE_TOKEN") });
		expect(both[INFRA].access).toBe(true);
		expect(both[INFRA].token?.name).toBe("OBSERVE_TOKEN");
	});
});
