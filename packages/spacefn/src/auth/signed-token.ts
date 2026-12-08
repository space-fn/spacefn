import { Clock, Duration, Effect, Redacted, Schema } from "effect";
import { Mac } from "effect/crypto";

import { hmacSign, hmacVerify } from "./crypto.ts";
import { fromBase64Url, randomBytes, toBase64Url } from "./encoding.ts";

const MIN_KEY_LENGTH = 32;

export interface TokenClaims<Purpose extends string = string> {
	/** What the token is for: the purpose its {@link SignedToken} was made with. */
	readonly purpose: Purpose;
	/** Who or what it is about, e.g. a user id. */
	readonly subject: string;
	/** Unique id. Record it when the token is used to make the token single-use. */
	readonly jti: string;
	/** Epoch ms after which the token is refused. */
	readonly expiresAt: number;
}

export class InvalidToken extends Schema.TaggedError<InvalidToken>()("InvalidToken", {
	reason: Schema.Literals(["malformed", "signature", "purpose", "expired"]),
	message: Schema.String,
}) {}

type Secret = string | Redacted.Redacted<string>;

const keyOf = (secret: Secret) => {
	const raw = Redacted.isRedacted(secret) ? Redacted.value(secret) : secret;
	if (raw.length < MIN_KEY_LENGTH)
		throw new RangeError(`Token keys need at least ${MIN_KEY_LENGTH} characters`);
	return new TextEncoder().encode(raw);
};

const invalid = (reason: InvalidToken["reason"], message: string) =>
	Effect.fail(new InvalidToken({ reason, message }));

/** Issues an HMAC-signed token for `purpose` about `subject`, valid for `ttl`. */
const sign = (
	claims: { readonly purpose: string; readonly subject: string },
	secret: Secret,
	ttl: Duration.Input,
): Effect.Effect<string> =>
	Effect.gen(function* () {
		const payload: TokenClaims = {
			...claims,
			jti: toBase64Url(randomBytes(16)),
			expiresAt:
				(yield* Clock.currentTimeMillis) + Duration.toMillis(Duration.fromInputUnsafe(ttl)),
		};
		const body = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
		const signature = yield* hmacSign(
			Mac.hmacSha256,
			keyOf(secret),
			new TextEncoder().encode(body),
		);
		return `${body}.${toBase64Url(signature)}`;
	});

const Claims = Schema.Struct({
	purpose: Schema.String,
	subject: Schema.String,
	jti: Schema.String,
	expiresAt: Schema.Number,
});

/**
 * Checks a token's signature, then its purpose and expiry, and returns its
 * claims. The signature comes first, so a forged token learns nothing more.
 */
const verify = <Purpose extends string>(
	token: string,
	secret: Secret | readonly Secret[],
	purpose: Purpose,
): Effect.Effect<TokenClaims<Purpose>, InvalidToken> =>
	Effect.gen(function* () {
		const [body, signature, extra] = token.split(".");
		if (!body || !signature || extra !== undefined)
			return yield* invalid("malformed", "Token is malformed");
		const signatureBytes = fromBase64Url(signature);
		const secrets: readonly Secret[] = Array.isArray(secret) ? secret : [secret as Secret];
		let valid = false;
		for (const one of secrets) {
			const key = keyOf(one);
			// Every key is tried, so the time doesn't say which one signed it.
			const matches =
				signatureBytes !== undefined &&
				(yield* hmacVerify(Mac.hmacSha256, key, signatureBytes, new TextEncoder().encode(body)));
			valid = valid || matches;
		}
		if (!valid) return yield* invalid("signature", "Token signature is invalid");
		const claims = yield* Effect.try({
			try: () => JSON.parse(new TextDecoder().decode(fromBase64Url(body))) as unknown,
			catch: () => new InvalidToken({ reason: "malformed", message: "Token is malformed" }),
		}).pipe(
			Effect.flatMap(Schema.decodeUnknownEffect(Claims)),
			Effect.mapError(
				() => new InvalidToken({ reason: "malformed", message: "Token is malformed" }),
			),
		);
		if (claims.purpose !== purpose)
			return yield* invalid("purpose", "Token is for a different purpose");
		if ((yield* Clock.currentTimeMillis) >= claims.expiresAt)
			return yield* invalid("expired", "Token has expired");
		return { ...claims, purpose };
	});

/**
 * One kind of signed, expiring token, such as the link in a password reset
 * mail, declared once with {@link SignedToken.make}. A token issued for one
 * purpose never verifies as another.
 */
export interface SignedToken<Purpose extends string> {
	readonly purpose: Purpose;
	readonly ttl: Duration.Duration;
	/** Issues a token about `subject` (e.g. a user id), valid for the declared `ttl`. */
	readonly issue: (subject: string, secret: Secret) => Effect.Effect<string>;
	/**
	 * Checks a token's signature, then its purpose and expiry, and returns its
	 * claims. `secret` can be a list, to change the secret without breaking the
	 * links already sent: issue with the new one, and verify with `[new, old]`
	 * until the old one's tokens have expired.
	 */
	readonly verify: (
		token: string,
		secret: Secret | readonly Secret[],
	) => Effect.Effect<TokenClaims<Purpose>, InvalidToken>;
}

/**
 * Declares a kind of signed token by its purpose, once, beside what issues it:
 *
 * ```ts
 * export const PasswordReset = SignedToken.make("password-reset", { ttl: "1 hour" });
 * const token = yield* PasswordReset.issue(String(user.id), yield* AuthSecret);
 * const claims = yield* PasswordReset.verify(token, yield* AuthSecret);
 * ```
 */
const make = <const Purpose extends string>(
	purpose: Purpose,
	options: { readonly ttl: Duration.Input },
): SignedToken<Purpose> => {
	const ttl = Duration.fromInputUnsafe(options.ttl);
	return {
		purpose,
		ttl,
		issue: (subject, secret) => sign({ purpose, subject }, secret, ttl),
		verify: (token, secret) => verify(token, secret, purpose),
	};
};

/** Signed, expiring tokens for links: email verification, password reset, invites. */
export const SignedToken = { make } as const;
