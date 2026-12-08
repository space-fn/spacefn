import { describe, expect, it } from "@effect/vitest";
import { Effect, Redacted } from "effect";
import { TestClock } from "effect/testing";

import { SignedToken } from "../src/auth/signed-token.ts";
import { base32Decode, base32Encode, Totp } from "../src/auth/totp.ts";

/** RFC 6238 test secret: the ASCII string "12345678901234567890". */
const rfcSecret = base32Encode(new TextEncoder().encode("12345678901234567890"));

const codeAt = (millis: number) =>
	Effect.gen(function* () {
		yield* TestClock.setTime(millis);
		return yield* Totp.code(rfcSecret);
	});

describe("Totp", () => {
	it("round-trips base32 as in RFC 4648", () => {
		expect(base32Encode(new TextEncoder().encode("foobar"))).toBe("MZXW6YTBOI");
		expect(new TextDecoder().decode(base32Decode("mzxw 6ytb oi"))).toBe("foobar");
		expect(base32Decode("not base32!")).toBeUndefined();
	});

	it.effect("matches the RFC 6238 SHA-1 vectors, to six digits", () =>
		Effect.gen(function* () {
			expect(yield* codeAt(59_000)).toBe("287082");
			expect(yield* codeAt(1_111_111_109_000)).toBe("081804");
			expect(yield* codeAt(1_234_567_890_000)).toBe("005924");
		}),
	);

	it.effect("accepts a step of drift and refuses replays", () =>
		Effect.gen(function* () {
			const previous = yield* codeAt(1_234_567_860_000);
			yield* TestClock.setTime(1_234_567_890_000);
			const check = yield* Totp.verify(previous, Redacted.make(rfcSecret));
			expect(check.valid).toBe(true);
			expect(yield* Totp.verify(previous, rfcSecret, { afterStep: check.step! })).toEqual({
				valid: false,
			});
			expect(yield* Totp.verify(previous, rfcSecret, { window: 0 })).toEqual({ valid: false });
			expect((yield* Totp.verify("000000", rfcSecret)).valid).toBe(false);
			// As people type it.
			const spaced = `${previous.slice(0, 3)} ${previous.slice(3)}`;
			expect((yield* Totp.verify(spaced, rfcSecret)).valid).toBe(true);
			// No window takes every code of the day: 10 steps at most.
			yield* TestClock.adjust("6 minutes");
			expect((yield* Totp.verify(previous, rfcSecret, { window: 1000 })).valid).toBe(false);
		}),
	);

	it("builds the otpauth URI and new 160-bit secrets", () => {
		expect(Totp.uri({ secret: "JBSWY3DP", issuer: "Space", account: "ada@example.com" })).toBe(
			"otpauth://totp/Space%3Aada%40example.com?secret=JBSWY3DP&issuer=Space&algorithm=SHA1&digits=6&period=30",
		);
		expect(base32Decode(Totp.newSecret())).toHaveLength(20);
		const codes = Totp.recoveryCodes();
		expect(new Set(codes).size).toBe(8);
		for (const code of codes) expect(code).toMatch(/^[A-Z2-7]{6}-[A-Z2-7]{6}$/);
	});
});

describe("SignedToken", () => {
	const secret = Redacted.make("a-secret-that-is-long-enough-123456");
	const Reset = SignedToken.make("reset", { ttl: "1 hour" });
	const Invite = SignedToken.make("invite", { ttl: "1 hour" });
	const PasswordReset = SignedToken.make("password-reset", { ttl: "1 hour" });

	it.effect("signs and verifies purpose, subject and expiry", () =>
		Effect.gen(function* () {
			const token = yield* Reset.issue("user-1", secret);
			const claims = yield* Reset.verify(token, secret);
			expect(claims).toMatchObject({ purpose: "reset", subject: "user-1", expiresAt: 3_600_000 });
			expect(claims.jti).toMatch(/^[A-Za-z0-9_-]{22}$/);

			expect(yield* Effect.flip(Invite.verify(token, secret))).toMatchObject({
				reason: "purpose",
			});
			yield* TestClock.adjust("1 hour");
			expect(yield* Effect.flip(Reset.verify(token, secret))).toMatchObject({
				reason: "expired",
			});
		}),
	);

	it.effect("verifies a token signed before it ran on Effect's Mac", () =>
		Effect.gen(function* () {
			// Signed by the WebCrypto code this replaced, at 1_700_000_000_000 for an hour.
			const token =
				"eyJwdXJwb3NlIjoicGFzc3dvcmQtcmVzZXQiLCJzdWJqZWN0IjoiNDIiLCJqdGkiOiJPYS1oX1N1TEROZWxIYVo4REkzeUZRIiwiZXhwaXJlc0F0IjoxNzAwMDAzNjAwMDAwfQ.LqWSZI-vO0tZp2YxnSwDr7dkn2ghTz6_wCu1WBqc-0g";
			yield* TestClock.setTime(1_700_000_000_000);
			expect(yield* PasswordReset.verify(token, "k".repeat(32))).toEqual({
				purpose: "password-reset",
				subject: "42",
				jti: "Oa-h_SuLDNelHaZ8DI3yFQ",
				expiresAt: 1_700_003_600_000,
			});
			expect(yield* Effect.flip(PasswordReset.verify(token, "j".repeat(32)))).toMatchObject({
				reason: "signature",
			});
		}),
	);

	it.effect("refuses forged and malformed tokens", () =>
		Effect.gen(function* () {
			const token = yield* Reset.issue("user-1", secret);
			const [body, signature] = token.split(".");
			const forgedBody = btoa(
				JSON.stringify({ purpose: "reset", subject: "admin", jti: "x", expiresAt: 9e15 }),
			).replace(/=+$/, "");
			for (const [bad, reason] of [
				[`${forgedBody}.${signature}`, "signature"],
				[`${body}.${signature}x`, "signature"],
				["nodot", "malformed"],
				[`${body}.${signature}.extra`, "malformed"],
			] as const)
				expect(yield* Effect.flip(Reset.verify(bad, secret)), bad).toMatchObject({
					reason,
				});
			const other = yield* Effect.flip(
				Reset.verify(token, "another-secret-long-enough-1234567890"),
			);
			expect(other.reason).toBe("signature");
			// After a rotation: the new secret first, the old one still verifies.
			const rotated = ["another-secret-long-enough-1234567890", secret];
			expect((yield* Reset.verify(token, rotated)).subject).toBe("user-1");
			expect((yield* Effect.flip(Reset.verify(token, []))).reason).toBe("signature");
		}),
	);
});
