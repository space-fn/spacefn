import { describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit } from "effect";
import { Totp } from "spacefn";
import { testApp } from "spacefn/testing";

import { Web } from "#infra/app.ts";
import { CurrentUser, SignIn, SignOut, SignUp } from "#modules/users/api.ts";

import {
	ConfirmTwoFactor,
	CreateToken,
	DisableTwoFactor,
	ListTokens,
	RevokeToken,
	SignInTwoFactor,
	StartTwoFactor,
	TwoFactorStatus,
} from "./api.ts";

const env = {
	AUTH_SECRET: "a-test-secret-that-is-long-enough!",
	APP_URL: "http://app.test",
};
const ada = { name: "Ada", email: "ada@example.com", password: "correct horse battery" };

const failure = (exit: Exit.Exit<unknown, unknown>) =>
	Exit.isFailure(exit) ? (Cause.squash(exit.cause) as { readonly _tag: string })._tag : undefined;

const value = <A, E>(exit: Exit.Exit<A, E>): A => {
	if (Exit.isFailure(exit)) throw new Error(Cause.pretty(exit.cause));
	return exit.value;
};

describe("account", () => {
	// it.effect's TestClock would reach app.run but not the RPC handlers: keep the real one.
	it.live("turns two-factor on, signs in with it, and off", () =>
		Effect.gen(function* () {
			const app = yield* testApp(Web, { env });
			value(yield* app.rpc(SignUp, ada));
			const { secret, uri } = value(yield* app.rpc(StartTwoFactor));
			expect(uri).toContain("otpauth://totp/mini-saas%3Aada%40example.com");
			expect(failure(yield* app.rpc(ConfirmTwoFactor, { code: "000000" }))).toBe("BadRequest");
			const code = yield* Totp.code(secret);
			const { recoveryCodes } = value(yield* app.rpc(ConfirmTwoFactor, { code }));
			expect(yield* app.rpc(TwoFactorStatus)).toEqual(Exit.succeed({ on: true, recoveryCodes: 8 }));

			yield* app.rpc(SignOut);
			const { challenge } = value(yield* app.rpc(SignIn, ada));
			expect(challenge).toBeTypeOf("string");
			// The password alone doesn't sign in.
			expect(yield* app.rpc(CurrentUser)).toEqual(Exit.succeed(null));
			// The code that confirmed it was used already.
			const replay = { challenge: challenge!, code };
			expect(failure(yield* app.rpc(SignInTwoFactor, replay))).toBe("Unauthorized");
			const forged = { challenge: "nope", code: recoveryCodes[0]! };
			expect(failure(yield* app.rpc(SignInTwoFactor, forged))).toBe("Unauthorized");
			value(yield* app.rpc(SignInTwoFactor, { challenge: challenge!, code: recoveryCodes[0]! }));
			expect(yield* app.rpc(CurrentUser)).toMatchObject({ value: { email: ada.email } });
			expect(yield* app.rpc(TwoFactorStatus)).toEqual(Exit.succeed({ on: true, recoveryCodes: 7 }));

			// A recovery code works once.
			expect(failure(yield* app.rpc(DisableTwoFactor, { code: recoveryCodes[0]! }))).toBe(
				"BadRequest",
			);
			value(yield* app.rpc(DisableTwoFactor, { code: recoveryCodes[1]! }));
			yield* app.rpc(SignOut);
			expect(value(yield* app.rpc(SignIn, ada))).toEqual({ challenge: null });
		}),
	);

	it.effect("makes, lists and revokes API tokens", () =>
		Effect.gen(function* () {
			const app = yield* testApp(Web, { env });
			value(yield* app.rpc(SignUp, ada));
			const { token } = value(
				yield* app.rpc(CreateToken, { name: "ci", abilities: ["issues:read"] }),
			);
			expect(token.length).toBeGreaterThan(20);
			const [listed, ...rest] = value(yield* app.rpc(ListTokens));
			expect(rest).toEqual([]);
			expect(listed).toMatchObject({ name: "ci", abilities: ["issues:read"], lastUsedAt: null });
			expect(failure(yield* app.rpc(RevokeToken, { id: "other" }))).toBe("NotFound");
			value(yield* app.rpc(RevokeToken, { id: listed!.id }));
			expect(yield* app.rpc(ListTokens)).toEqual(Exit.succeed([]));
		}),
	);
});
