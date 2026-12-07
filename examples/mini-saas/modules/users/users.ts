// The users module's server side: what api.server.ts and the verify-email route run.
import { Effect, Option } from "effect";
import {
	Auth,
	BadRequest,
	clientNetwork,
	Conflict,
	Password,
	rateLimit,
	SignedToken,
	Unauthorized,
} from "spacefn";

import { AuthSecret } from "#infra/auth.ts";
import { challengeFor } from "#modules/account/account.ts";

import { SendPasswordReset, SendVerification } from "./jobs.ts";
import { User } from "./models.ts";
import { PASSWORD_RESET, resetSubject, VERIFY_EMAIL, verifySubject } from "./tokens.ts";

// Checked when no account has the email, so that takes as long as a wrong password.
const NO_ACCOUNT =
	"pbkdf2-sha256$100000$F7sPdHkyr1YvQPlwb-VvVw$e83z3QcSZ6hmrov6fVcOsPQy6ytVMno98H628CmR1Vo";

const normalize = (email: string) => email.trim().toLowerCase();

const byEmail = (email: string) =>
	User.query()
		.where(User.columns.email.eq(normalize(email)))
		.first();

/**
 * Counts a sign-in try, failing with TooManyRequests past `limit`. Password
 * hashing can't stop guessing online on its own. The small count is per email
 * and client address together, so a stranger's wrong guesses don't lock the
 * owner out; the email alone gets a larger one, against guesses from many addresses.
 */
const limitTries = (action: string, email: string, limit: number) =>
	Effect.gen(function* () {
		const window = "15 minutes";
		const account = normalize(email);
		const address = yield* clientNetwork;
		yield* rateLimit(`${action}:${account}:${address}`, { limit, window });
		yield* rateLimit(`${action}:${account}`, { limit: limit * 10, window });
		yield* rateLimit(`${action}:${address}`, { limit: limit * 4, window });
	}).pipe(Effect.catchTag("RateLimiterError", Effect.die));

/**
 * Counts mail sent to an email, per email and per client address. Here the
 * email's own count stays small: it is the owner's inbox that fills.
 */
const limitMail = (action: string, email: string, limit: number) =>
	Effect.gen(function* () {
		const window = "15 minutes";
		yield* rateLimit(`${action}:${normalize(email)}`, { limit, window });
		yield* rateLimit(`${action}:${yield* clientNetwork}`, { limit: limit * 4, window });
	}).pipe(Effect.catchTag("RateLimiterError", Effect.die));

/**
 * Counts a try per client address alone, for what has no account to count by
 * yet: signing up, which sends mail, and its check of whether an email is taken.
 */
const limitAddress = (action: string, limit: number) =>
	Effect.gen(function* () {
		yield* rateLimit(`${action}:${yield* clientNetwork}`, { limit, window: "15 minutes" });
	}).pipe(Effect.catchTag("RateLimiterError", Effect.die));

/** The signed-in user's name and email, or `null`. */
export const current = Effect.map(Auth.userOption, (user) =>
	Option.match(user, {
		onNone: () => null,
		onSome: ({ name, email }) => ({ name, email }),
	}),
);

export const signIn = ({
	email,
	password,
}: {
	readonly email: string;
	readonly password: string;
}) =>
	Effect.gen(function* () {
		yield* limitTries("sign-in", email, 5);
		const found = yield* byEmail(email);
		const stored = Option.match(found, {
			onNone: () => NO_ACCOUNT,
			onSome: (user) => user.password,
		});
		const check = yield* Password.verify(password, stored);
		if (Option.isNone(found) || !check.valid)
			return yield* new Unauthorized({ message: "That email and password don't match an account" });
		const user = found.value;
		if (check.needsRehash)
			yield* Password.hash(password).pipe(
				Effect.flatMap((hash) => user.update({ password: hash })),
				Effect.ignore,
			);
		const challenge = yield* challengeFor(user);
		if (challenge === null) yield* Auth.login(user);
		return { challenge };
	});

/**
 * Sign-up says when an email has an account, as most sites do: the form can't be
 * useful otherwise, and the counts above keep it from listing who is here.
 * forgotPassword below doesn't say. To keep it from sign-up too, answer the same
 * either way and mail the address "you have an account already" instead.
 */
const TAKEN = "That email has an account already: sign in instead";

const hashOrBadRequest = (password: string) =>
	Password.hash(password).pipe(
		Effect.catchTag("WeakPassword", ({ message }) => Effect.fail(new BadRequest({ message }))),
	);

export const signUp = (input: {
	readonly name: string;
	readonly email: string;
	readonly password: string;
}) =>
	Effect.gen(function* () {
		yield* limitAddress("sign-up", 10);
		const email = normalize(input.email);
		if (Option.isSome(yield* byEmail(email))) return yield* new Conflict({ message: TAKEN });
		const password = yield* hashOrBadRequest(input.password);
		const user = yield* User.create({
			name: input.name,
			email,
			password,
			email_verified_at: null,
		}).pipe(
			// Two sign-ups for one email at once: both passed the check, and the second insert loses.
			Effect.catchIf(
				(error) => error.reason._tag === "UniqueViolation",
				() => Effect.fail(new Conflict({ message: TAKEN })),
			),
		);
		yield* SendVerification.dispatch({ user }).pipe(Effect.orDie);
		yield* Auth.login(user);
	});

/** SignUp's precheck: whether the email has an account already. */
export const checkSignUp = ({ email }: { readonly email?: string }) =>
	Effect.gen(function* () {
		if (email === undefined) return {};
		// It runs as the visitor types, so it gets more tries than signing up, but not endless ones.
		yield* limitAddress("check-sign-up", 60);
		if (Option.isNone(yield* byEmail(normalize(email)))) return {};
		return { email: [TAKEN] };
	});

export const signOut = Auth.logout;

export const forgotPassword = ({ email }: { readonly email: string }) =>
	Effect.gen(function* () {
		yield* limitMail("forgot-password", email, 3);
		// Sent whether the email has an account or not, so the answer and its time don't say which.
		yield* SendPasswordReset.dispatch({ email: normalize(email) }).pipe(Effect.orDie);
	});

const EXPIRED = new BadRequest({
	message: "This link expired or was used already. Ask for a new one",
});

/** The user a token from mail names, if it is still good. */
const userOf = (token: string, purpose: string) =>
	Effect.gen(function* () {
		const claims = yield* SignedToken.verify(token, yield* AuthSecret, purpose);
		const [id] = claims.subject.split(".");
		const user = yield* User.find(Number(id));
		return Option.isSome(user)
			? Option.some({ user: user.value, subject: claims.subject })
			: Option.none();
	}).pipe(Effect.catchTag("InvalidToken", () => Effect.succeed(Option.none())));

export const resetPassword = ({
	token,
	password,
}: {
	readonly token: string;
	readonly password: string;
}) =>
	Effect.gen(function* () {
		const found = yield* userOf(token, PASSWORD_RESET);
		if (Option.isNone(found) || found.value.subject !== (yield* resetSubject(found.value.user)))
			return yield* EXPIRED;
		const user = yield* found.value.user.update({ password: yield* hashOrBadRequest(password) });
		// Whoever knew the old password is signed out everywhere, and the API tokens they made end.
		yield* Auth.logoutAll(user, { tokens: true });
		yield* Auth.login(user);
	});

/** Marks the email of the token's user verified. `false` when the token is no good. */
export const verifyEmail = (token: string) =>
	Effect.gen(function* () {
		const found = yield* userOf(token, VERIFY_EMAIL);
		// A link mailed to an address the user has since changed doesn't verify the new one.
		if (Option.isNone(found) || found.value.subject !== (yield* verifySubject(found.value.user)))
			return false;
		const { user } = found.value;
		if (user.email_verified_at === null) yield* user.update({ email_verified_at: Date.now() });
		return true;
	});
