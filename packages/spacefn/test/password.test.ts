import { describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit } from "effect";
import { vi } from "vitest";

import { constantTimeEqual, fromBase64Url, toBase64Url } from "../src/auth/encoding.ts";
import { MAX_ITERATIONS, Password, RECOMMENDED_ITERATIONS } from "../src/auth/password.ts";

const fast = { iterations: 1000 };

/** PBKDF2 of the bytes as given, with no normalizing. */
const rawPbkdf2 = (password: string, salt: Uint8Array<ArrayBuffer>) =>
	Effect.promise(async () => {
		const key = await crypto.subtle.importKey(
			"raw",
			new TextEncoder().encode(password),
			"PBKDF2",
			false,
			["deriveBits"],
		);
		return new Uint8Array(
			await crypto.subtle.deriveBits(
				{ name: "PBKDF2", salt, iterations: 1000, hash: "SHA-256" },
				key,
				256,
			),
		);
	});

describe("encoding", () => {
	it("round-trips base64url without padding, + or /", () => {
		const bytes = Uint8Array.from([0, 1, 254, 255, 63, 62]);
		const text = toBase64Url(bytes);
		expect(text).not.toMatch(/[+/=]/);
		expect(fromBase64Url(text)).toEqual(bytes);
		expect(fromBase64Url("not base64!")).toBeUndefined();
		expect(fromBase64Url("a")).toBeUndefined();
		// The last character's spare bits must be zero: one value, one spelling.
		expect(fromBase64Url("AQIDBA")).toEqual(Uint8Array.from([1, 2, 3, 4]));
		expect(fromBase64Url("AQIDBB")).toBeUndefined();
		// Effect's decoder takes these; spacefn takes one spelling only.
		for (const other of [
			"AQIDBA==",
			"AQIDBA=",
			"AQID\nBA",
			"AQID BA",
			"AQIDBA\n",
			"AQ+DBA",
			"AQ/DBA",
		])
			expect(fromBase64Url(other), other).toBeUndefined();
		expect(fromBase64Url("")).toEqual(new Uint8Array());
	});

	it("compares every byte and the length", () => {
		expect(constantTimeEqual(Uint8Array.from([1, 2]), Uint8Array.from([1, 2]))).toBe(true);
		expect(constantTimeEqual(Uint8Array.from([1, 2]), Uint8Array.from([1, 3]))).toBe(false);
		expect(constantTimeEqual(Uint8Array.from([1]), Uint8Array.from([1, 2]))).toBe(false);
		expect(constantTimeEqual(Uint8Array.from([1, 2]), Uint8Array.from([1]))).toBe(false);
		expect(constantTimeEqual(new Uint8Array(), Uint8Array.from([0]))).toBe(false);
		expect(constantTimeEqual(new Uint8Array(), new Uint8Array())).toBe(true);
	});
});

describe("Password", () => {
	it.effect("records the algorithm and iterations, with a fresh salt each time", () =>
		Effect.gen(function* () {
			const a = yield* Password.hash("correct horse battery", fast);
			const b = yield* Password.hash("correct horse battery", fast);
			const [algorithm, count, salt, key] = a.split("$");
			expect([algorithm, count]).toEqual(["pbkdf2-sha256", "1000"]);
			expect(fromBase64Url(salt!)).toHaveLength(16);
			expect(fromBase64Url(key!)).toHaveLength(32);
			expect(a).not.toBe(b);
		}),
	);

	it.effect("verifies the right password and rejects others", () =>
		Effect.gen(function* () {
			const stored = yield* Password.hash("correct horse battery", fast);
			expect(yield* Password.verify("correct horse battery", stored, fast)).toEqual({
				valid: true,
				needsRehash: false,
			});
			expect((yield* Password.verify("battery staple horse", stored, fast)).valid).toBe(false);
			expect((yield* Password.verify("", stored, fast)).valid).toBe(false);
			expect((yield* Password.verify("x".repeat(2000), stored, fast)).valid).toBe(false);
		}),
	);

	it.effect("flags hashes below the target iterations for a rehash", () =>
		Effect.gen(function* () {
			const old = yield* Password.hash("correct horse battery", fast);
			expect(
				(yield* Password.verify("correct horse battery", old, { iterations: 5000 })).needsRehash,
			).toBe(true);
		}),
	);

	it.effect("mixes in the pepper", () =>
		Effect.gen(function* () {
			const stored = yield* Password.hash("correct horse battery", { ...fast, pepper: "s1" });
			expect(
				(yield* Password.verify("correct horse battery", stored, { ...fast, pepper: "s1" })).valid,
			).toBe(true);
			expect(
				(yield* Password.verify("correct horse battery", stored, { ...fast, pepper: "s2" })).valid,
			).toBe(false);
		}),
	);

	it.effect("refuses passwords outside the length policy", () =>
		Effect.gen(function* () {
			expect(yield* Effect.flip(Password.hash("short"))).toMatchObject({
				_tag: "WeakPassword",
				reason: "too-short",
			});
			expect(yield* Effect.flip(Password.hash("x".repeat(1025)))).toMatchObject({
				reason: "too-long",
			});
		}),
	);

	it.effect("takes one password in either Unicode spelling, and counts characters", () =>
		Effect.gen(function* () {
			const nfc = "caf\u00e9 au lait chaud";
			const nfd = "cafe\u0301 au lait chaud";
			const stored = yield* Password.hash(nfc, fast);
			expect((yield* Password.verify(nfd, stored, fast)).valid).toBe(true);
			// Six emoji are twelve UTF-16 units but six characters.
			expect(yield* Effect.flip(Password.hash("😀".repeat(6), fast))).toMatchObject({
				reason: "too-short",
			});
			expect((yield* Password.hash("😀".repeat(12), fast)).split("$")).toHaveLength(4);
		}),
	);

	it.effect("still verifies a hash made of the password as typed, due for a rehash", () =>
		Effect.gen(function* () {
			const typed = "cafe\u0301 au lait chaud";
			// As `hash` made them before it normalized: PBKDF2 of the typed bytes.
			const salt = new Uint8Array(16);
			const key = rawPbkdf2(typed, salt);
			const old = ["pbkdf2-sha256", 1000, toBase64Url(salt), toBase64Url(yield* key)].join("$");
			expect(yield* Password.verify(typed, old, fast)).toEqual({ valid: true, needsRehash: true });
			expect((yield* Password.verify("caf\u00e9 au lait chaud", old, fast)).valid).toBe(false);
		}),
	);

	it.effect("verifies hashes made before it ran on Effect's Kdf and Mac", () =>
		Effect.gen(function* () {
			// Made by the WebCrypto code this replaced.
			const plain =
				"pbkdf2-sha256$1000$t9yfBoI2WUVHi-V0u4Yl4A$ExLY-HD7wvXSMTaTtgZpKQusAVljid3hNe9cmjNLxaM";
			const peppered =
				"pbkdf2-sha256$1000$tB4u14-gHk2dfHNk3UuHlQ$fnjUQszdBN6YvNLaXUrTAmR9fojawOog9K3cs3_SkYI";
			const pepper = { ...fast, pepper: "a server-side pepper" };
			expect((yield* Password.verify("correct horse battery", plain, fast)).valid).toBe(true);
			expect((yield* Password.verify("correct horse batterY", plain, fast)).valid).toBe(false);
			expect((yield* Password.verify("correct horse battery", peppered, pepper)).valid).toBe(true);
			expect((yield* Password.verify("correct horse battery", peppered, fast)).valid).toBe(false);
		}),
	);

	it("tells its own hashes from another library's", () => {
		expect(Password.isHash("pbkdf2-sha256$1000$AAAA$AAAA")).toBe(true);
		expect(Password.isHash("$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy")).toBe(
			false,
		);
		expect(Password.isHash("")).toBe(false);
	});

	it.effect("takes OWASP's count off Workers, and refuses it on one", () =>
		Effect.gen(function* () {
			const strong = { iterations: RECOMMENDED_ITERATIONS };
			const hash = yield* Password.hash("correct horse battery", strong);
			expect(hash.split("$")[1]).toBe("600000");
			expect(yield* Password.verify("correct horse battery", hash, strong)).toEqual({
				valid: true,
				needsRehash: false,
			});
			// A hash at the default is due for a rehash once the App asks for more.
			const old = yield* Password.hash("correct horse battery");
			expect((yield* Password.verify("correct horse battery", old, strong)).needsRehash).toBe(true);

			vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
			try {
				const refused = [
					Password.hash("correct horse battery", strong),
					Password.verify("x", hash),
				];
				for (const effect of refused) {
					const exit = yield* Effect.exit(effect as Effect.Effect<unknown, unknown>);
					expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
				}
				expect((yield* Password.verify("correct horse battery", old)).valid).toBe(true);
			} finally {
				vi.unstubAllGlobals();
			}
		}),
	);

	it.effect("defaults to the Workers limit and dies on a malformed stored hash", () =>
		Effect.gen(function* () {
			expect(MAX_ITERATIONS).toBe(100_000);
			expect((yield* Password.hash("correct horse battery")).split("$")[1]).toBe("100000");
			const exit = yield* Effect.exit(Password.verify("correct horse battery", "md5$x"));
			expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
		}),
	);
});
