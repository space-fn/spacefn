import { describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit } from "effect";
import { testApp } from "spacefn/testing";

import { Web } from "#infra/app.ts";

import { CurrentUser, ForgotPassword, ResetPassword, SignIn, SignOut, SignUp } from "./api.ts";
import { ResetPasswordMail, VerifyEmailMail } from "./mail.ts";
import { User } from "./models.ts";

const PASSWORD = "correct horse battery";
const signUp = { name: "Ada", email: "Ada@Example.com", password: PASSWORD };

/** The App in memory; like a browser, it keeps the session cookie between calls. */
const users = testApp(Web, {
	env: { AUTH_SECRET: "a-test-secret-that-is-long-enough!", APP_URL: "http://app.test" },
});

/** The `_tag` a call failed with. */
const failure = (exit: Exit.Exit<unknown, unknown>) =>
	Exit.isFailure(exit) ? (Cause.squash(exit.cause) as { readonly _tag: string })._tag : undefined;

/** The link in a mail the App sent. */
const linkIn = (mail: { readonly html: string }) => /href="([^"]+)"/.exec(mail.html)![1]!;

describe("users", () => {
	it.effect("signs up, out and back in", () =>
		Effect.gen(function* () {
			const app = yield* users;
			expect(Exit.isSuccess(yield* app.rpc(SignUp, signUp))).toBe(true);
			expect(yield* app.rpc(CurrentUser)).toMatchObject({ value: { email: "ada@example.com" } });
			expect(failure(yield* app.rpc(SignUp, signUp))).toBe("Conflict");

			yield* app.rpc(SignOut);
			expect(yield* app.rpc(CurrentUser)).toEqual(Exit.succeed(null));
			const wrong = yield* app.rpc(SignIn, {
				email: "ada@example.com",
				password: "wrong password!",
			});
			expect(failure(wrong)).toBe("Unauthorized");
			const nobody = yield* app.rpc(SignIn, { email: "nobody@example.com", password: PASSWORD });
			expect(failure(nobody)).toBe("Unauthorized");
			const signIn = yield* app.rpc(SignIn, { email: " ADA@example.com", password: PASSWORD });
			expect(Exit.isSuccess(signIn)).toBe(true);
			expect(yield* app.rpc(CurrentUser)).toMatchObject({ value: { name: "Ada" } });
		}),
	);

	it.effect("answers Conflict to the second of two sign-ups at once", () =>
		Effect.gen(function* () {
			const app = yield* users;
			const both = yield* Effect.all([app.rpc(SignUp, signUp), app.rpc(SignUp, signUp)], {
				concurrency: 2,
			});
			expect(both.map(failure)).toContain("Conflict");
			expect(both.filter(Exit.isSuccess)).toHaveLength(1);
		}),
	);

	it.effect("tells the register form, without signing up, that an email is taken", () =>
		Effect.gen(function* () {
			const app = yield* users;
			expect(yield* app.rpc(SignUp.precheck, { email: "ada@example.com" })).toEqual(
				Exit.succeed({ email: [] }),
			);
			yield* app.rpc(SignUp, signUp);
			expect(yield* app.rpc(SignUp.precheck, { email: "ADA@example.com" })).toEqual(
				Exit.succeed({ email: ["That email has an account already: sign in instead"] }),
			);
			expect(yield* app.rpc(SignUp.precheck, { password: "short" })).toEqual(
				Exit.succeed({ password: ["Use 12 characters or more"] }),
			);
		}),
	);

	it.effect("refuses a short password", () =>
		Effect.gen(function* () {
			const app = yield* users;
			expect(failure(yield* app.rpc(SignUp, { ...signUp, password: "short" }))).toBe("FieldErrors");
		}),
	);

	it.effect("verifies an email with the mailed link", () =>
		Effect.gen(function* () {
			const app = yield* users;
			yield* app.rpc(SignUp, signUp);
			const [mail] = app.mail.sent(VerifyEmailMail);
			const link = linkIn(mail!);
			expect(link).toMatch(/^http:\/\/app\.test\/verify-email\//);
			const path = new URL(link).pathname;
			expect((yield* app.fetch(`${path}x`)).status).toBe(400);
			const verified = yield* app.fetch(path);
			expect(verified.status).toBe(303);
			expect(verified.headers.get("location")).toBe("/");
		}),
	);

	it.effect("doesn't verify an address the link wasn't mailed to", () =>
		Effect.gen(function* () {
			const app = yield* users;
			yield* app.rpc(SignUp, signUp);
			const path = new URL(linkIn(app.mail.sent(VerifyEmailMail)[0]!)).pathname;
			const [user] = yield* app.run(User.query().get());
			yield* app.run(user!.update({ email: "new@example.com" }));
			expect((yield* app.fetch(path)).status).toBe(400);
		}),
	);

	it.effect("resets a password once with the mailed link", () =>
		Effect.gen(function* () {
			const app = yield* users;
			yield* app.rpc(SignUp, signUp);
			yield* app.rpc(SignOut);
			expect(Exit.isSuccess(yield* app.rpc(ForgotPassword, { email: "nobody@example.com" }))).toBe(
				true,
			);
			yield* app.rpc(ForgotPassword, { email: "ada@example.com" });
			const [mail] = app.mail.sent(ResetPasswordMail);
			const token = linkIn(mail!).split("/reset-password/")[1]!;

			const password = "a brand new password";
			expect(Exit.isSuccess(yield* app.rpc(ResetPassword, { token, password }))).toBe(true);
			expect(yield* app.rpc(CurrentUser)).toMatchObject({ value: { name: "Ada" } });
			const again = yield* app.rpc(ResetPassword, { token, password: "yet another password" });
			expect(failure(again)).toBe("BadRequest");
			yield* app.rpc(SignOut);
			const old = yield* app.rpc(SignIn, { email: "ada@example.com", password: PASSWORD });
			expect(failure(old)).toBe("Unauthorized");
			expect(Exit.isSuccess(yield* app.rpc(SignIn, { email: "ada@example.com", password }))).toBe(
				true,
			);
		}),
	);

	it.effect("stops guessing passwords and asking for reset mail after a few tries", () =>
		Effect.gen(function* () {
			const app = yield* users;
			const guess = { email: "ada@example.com", password: "wrong password!" };
			for (let i = 0; i < 5; i++)
				expect(failure(yield* app.rpc(SignIn, guess))).toBe("Unauthorized");
			expect(failure(yield* app.rpc(SignIn, guess))).toBe("TooManyRequests");

			const ask = { email: "ada@example.com" };
			for (let i = 0; i < 3; i++)
				expect(Exit.isSuccess(yield* app.rpc(ForgotPassword, ask))).toBe(true);
			expect(failure(yield* app.rpc(ForgotPassword, ask))).toBe("TooManyRequests");
		}),
	);

	it.effect("stops signing up over and over from one address", () =>
		Effect.gen(function* () {
			const app = yield* users;
			expect(Exit.isSuccess(yield* app.rpc(SignUp, signUp))).toBe(true);
			for (let i = 0; i < 9; i++) expect(failure(yield* app.rpc(SignUp, signUp))).toBe("Conflict");
			expect(failure(yield* app.rpc(SignUp, signUp))).toBe("TooManyRequests");
		}),
	);

	it.effect("keeps the language picked at /lang/:locale, and goes back", () =>
		Effect.gen(function* () {
			const app = yield* users;
			const picked = yield* app.fetch("/lang/fr", {
				headers: { referer: "http://app.test/login?to=/account", host: "app.test" },
			});
			expect([picked.status, picked.headers.get("location")]).toEqual([303, "/login?to=/account"]);
			expect(picked.headers.get("set-cookie")).toContain("lang=fr");
			const login = yield* app.fetch("/login", { headers: { cookie: "lang=fr" } });
			expect(yield* Effect.promise(() => login.text())).toContain('<html lang="fr"');

			const elsewhere = yield* app.fetch("/lang/en", {
				headers: { referer: "https://evil.test/" },
			});
			expect(elsewhere.headers.get("location")).toBe("/");
			expect((yield* app.fetch("/lang/de")).status).not.toBe(303);
		}),
	);
});
