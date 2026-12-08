// The account page's server side: two-factor sign-in and API tokens.
import { Effect, Option, Schema } from "effect";
import {
	Auth,
	BadRequest,
	clientNetwork,
	NotFound,
	Password,
	RateLimit,
	SignedToken,
	Totp,
	Unauthorized,
} from "spacefn";
import type { Ability } from "spacefn/ui";

import { AuthSecret } from "#infra/auth.ts";
import { TwoFactor, User } from "#modules/users/models.ts";

/** The token SignIn answers with when the user has two-factor on. */
export const TwoFactorChallenge = SignedToken.make("two-factor", { ttl: "5 minutes" });

const ISSUER = "mini-saas";

const twoFactorOf = (user: User) =>
	TwoFactor.query().where(TwoFactor.columns.userId.eq(user.id)).first();

const confirmedOf = (user: User) =>
	Effect.map(
		twoFactorOf(user),
		Option.filter((row) => row.confirmedAt !== null),
	);

const hashes = (row: TwoFactor): string[] => JSON.parse(row.recoveryCodes) as string[];

/**
 * The challenge SignIn answers in place of signing in, when `user` has
 * two-factor on: a token good for five minutes. `null` when it is off.
 */
export const challengeFor = (user: User) =>
	Effect.gen(function* () {
		if (Option.isNone(yield* confirmedOf(user))) return null;
		return yield* TwoFactorChallenge.issue(String(user.id), yield* AuthSecret);
	});

/**
 * Checks a code from the app, then a recovery code, which is used up. A TOTP
 * code works once: the step it matched is kept.
 */
const check = (row: TwoFactor, code: string) =>
	Effect.gen(function* () {
		const totp = yield* Totp.verify(code, row.secret, { afterStep: row.lastStep ?? undefined });
		if (totp.valid) {
			yield* row.update({ lastStep: totp.step ?? null });
			return true;
		}
		const left = hashes(row);
		for (const [index, hash] of left.entries()) {
			if (!(yield* Password.verify(code.trim().toUpperCase(), hash)).valid) continue;
			yield* row.update({ recoveryCodes: JSON.stringify(left.filter((_, at) => at !== index)) });
			return true;
		}
		return false;
	});

export const status = Effect.gen(function* () {
	const found = yield* confirmedOf(yield* Auth.user);
	return Option.match(found, {
		onNone: () => ({ on: false, recoveryCodes: 0 }),
		onSome: (row) => ({ on: true, recoveryCodes: hashes(row).length }),
	});
});

export const start = Effect.gen(function* () {
	const user = yield* Auth.user;
	const secret = Totp.newSecret();
	const found = yield* twoFactorOf(user);
	if (Option.isSome(found)) {
		if (found.value.confirmedAt !== null)
			return yield* Effect.die("Two-factor sign-in is on already: turn it off first");
		yield* found.value.update({ secret, lastStep: null });
	} else {
		yield* TwoFactor.create({
			userId: user.id,
			secret,
			recoveryCodes: "[]",
			confirmedAt: null,
			lastStep: null,
		});
	}
	return { secret, uri: Totp.uri({ secret, issuer: ISSUER, account: user.email }) };
});

const WRONG = new BadRequest({ message: "That code isn't right. Try the next one" });

export const confirm = ({ code }: { readonly code: string }) =>
	Effect.gen(function* () {
		const found = yield* twoFactorOf(yield* Auth.user);
		if (Option.isNone(found) || found.value.confirmedAt !== null) return yield* WRONG;
		const row = found.value;
		const totp = yield* Totp.verify(code, row.secret);
		if (!totp.valid) return yield* WRONG;
		const recoveryCodes = Totp.recoveryCodes();
		const hashed = yield* Effect.forEach(recoveryCodes, (one) => Password.hash(one)).pipe(
			Effect.orDie,
		);
		yield* row.update({
			recoveryCodes: JSON.stringify(hashed),
			confirmedAt: Date.now(),
			lastStep: totp.step ?? null,
		});
		return { recoveryCodes };
	});

export const disable = ({ code }: { readonly code: string }) =>
	Effect.gen(function* () {
		const found = yield* confirmedOf(yield* Auth.user);
		if (Option.isNone(found) || !(yield* check(found.value, code))) return yield* WRONG;
		yield* found.value.delete();
	});

/** Code tries per client network: a code is six digits, so it can't take many guesses. */
const TwoFactorTries = RateLimit.make("two-factor", {
	key: Schema.String,
	limit: 10,
	window: "15 minutes",
});

/** The second step of signing in: the challenge from SignIn and a code. */
export const signInTwoFactor = ({
	challenge,
	code,
}: {
	readonly challenge: string;
	readonly code: string;
}) =>
	Effect.gen(function* () {
		const refused = new Unauthorized({ message: "That code isn't right, or the sign-in expired" });
		yield* TwoFactorTries.hit(yield* clientNetwork).pipe(
			Effect.catchTag("RateLimiterError", Effect.die),
		);
		const claims = yield* TwoFactorChallenge.verify(challenge, yield* AuthSecret).pipe(
			Effect.catchTag("InvalidToken", () => Effect.fail(refused)),
		);
		const user = yield* User.find(Number(claims.subject));
		if (Option.isNone(user)) return yield* refused;
		const row = yield* confirmedOf(user.value);
		if (Option.isNone(row) || !(yield* check(row.value, code))) return yield* refused;
		yield* Auth.login(user.value);
	});

export const tokens = Effect.gen(function* () {
	const list = yield* Auth.tokens(yield* Auth.user);
	return list.map((token) => ({
		id: token.id,
		name: token.name,
		abilities: token.abilities,
		lastUsedAt: token.lastUsedAt?.getTime() ?? null,
	}));
});

export const createToken = ({
	name,
	abilities,
}: {
	readonly name: string;
	readonly abilities: readonly Ability[];
}) =>
	Effect.map(
		Effect.flatMap(Auth.user, (user) => Auth.token({ user, name, abilities })),
		(token) => ({ token }),
	);

export const revokeToken = ({ id }: { readonly id: string }) =>
	Effect.gen(function* () {
		const user = yield* Auth.user;
		const list = yield* Auth.tokens(user);
		if (!list.some((token) => token.id === id))
			return yield* new NotFound({ message: "No such token" });
		yield* Auth.revokeToken(user, id);
	});
