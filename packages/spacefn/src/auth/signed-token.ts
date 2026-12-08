import { Clock, Duration, Effect, Redacted, Schema } from "effect";
import { Mac } from "effect/crypto";

import type { DurationInput } from "../duration.ts";
import { keyBytes } from "../services/crypt.ts";
import { hmacSign, hmacVerify } from "./crypto.ts";
import { fromBase64Url, randomBytes, toBase64Url } from "./encoding.ts";

const MIN_KEY_LENGTH = 32;

export interface TokenClaims<Purpose extends string = string, Subject = string> {
	/** What the token is for: the purpose its {@link SignedToken} was made with. */
	readonly purpose: Purpose;
	/** Who or what it is about, e.g. a user id, as the declared `subject` Schema decodes it. */
	readonly subject: Subject;
	/** Unique id. Record it when the token is used to make the token single-use. */
	readonly jti: string;
	/** Epoch ms after which the token is refused. */
	readonly expiresAt: number;
}

export class InvalidToken extends Schema.TaggedError<InvalidToken>()("InvalidToken", {
	reason: Schema.Literals(["malformed", "signature", "purpose", "expired"]),
	message: Schema.String,
}) {}

const encoder = new TextEncoder();

const invalid = (reason: InvalidToken["reason"], message: string) =>
	Effect.fail(new InvalidToken({ reason, message }));

const malformed = () => new InvalidToken({ reason: "malformed", message: "Token is malformed" });

/** Signs `subject`, already encoded, for `purpose` under `key`, valid for `ttl`. */
const sign = (purpose: string, subject: unknown, key: Uint8Array, ttl: Duration.Duration) =>
	Effect.gen(function* () {
		const payload = {
			purpose,
			subject,
			jti: toBase64Url(randomBytes(16)),
			expiresAt: (yield* Clock.currentTimeMillis) + Duration.toMillis(ttl),
		};
		const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
		const signature = yield* hmacSign(Mac.hmacSha256, key, encoder.encode(body));
		return `${body}.${toBase64Url(signature)}`;
	});

/**
 * Checks a token's signature against each of `keys`, then its purpose and
 * expiry, and decodes its subject. The signature comes first, so a forged
 * token learns nothing more.
 */
const check = <Purpose extends string, Subject>(
	token: string,
	keys: readonly Uint8Array[],
	purpose: Purpose,
	subject: Schema.Codec<Subject, unknown>,
): Effect.Effect<TokenClaims<Purpose, Subject>, InvalidToken> =>
	Effect.gen(function* () {
		const [body, signature, extra] = token.split(".");
		if (!body || !signature || extra !== undefined)
			return yield* invalid("malformed", "Token is malformed");
		const signatureBytes = fromBase64Url(signature);
		let valid = false;
		for (const key of keys) {
			// Every key is tried, so the time doesn't say which one signed it.
			const matches =
				signatureBytes !== undefined &&
				(yield* hmacVerify(Mac.hmacSha256, key, signatureBytes, encoder.encode(body)));
			valid = valid || matches;
		}
		if (!valid) return yield* invalid("signature", "Token signature is invalid");
		const claims = yield* Effect.try({
			try: () => JSON.parse(new TextDecoder().decode(fromBase64Url(body))) as unknown,
			catch: malformed,
		}).pipe(
			Effect.flatMap(
				Schema.decodeUnknownEffect(
					Schema.Struct({
						purpose: Schema.String,
						subject,
						jti: Schema.String,
						expiresAt: Schema.Number,
					}),
				),
			),
			Effect.mapError(malformed),
		);
		if (claims.purpose !== purpose)
			return yield* invalid("purpose", "Token is for a different purpose");
		if ((yield* Clock.currentTimeMillis) >= claims.expiresAt)
			return yield* invalid("expired", "Token has expired");
		return { ...claims, purpose };
	});

/** Signing keys are derived from `APP_KEY`, so a token's signature can't stand for anything else made with it. */
const LABEL = encoder.encode("spacefn/signed-token/v1");

/** The keys derived from `APP_KEY`, then from `APP_PREVIOUS_KEYS`. Dies without `APP_KEY`. */
const appKeys = Effect.flatMap(keyBytes, (keys) =>
	Effect.forEach(keys, (key) => hmacSign(Mac.hmacSha256, key, LABEL)),
);

/**
 * One kind of signed, expiring token, such as the link in a password reset
 * mail, declared once with {@link SignedToken.make}. A token issued for one
 * purpose never verifies as another.
 */
export interface SignedToken<Purpose extends string, Subject> {
	readonly purpose: Purpose;
	readonly ttl: Duration.Duration;
	/** Issues a token about `subject` (e.g. a user id), valid for the declared `ttl`. */
	readonly issue: (subject: Subject) => Effect.Effect<string>;
	/**
	 * Checks a token's signature, then its purpose and expiry, and returns its
	 * claims. A token signed with a key now in `APP_PREVIOUS_KEYS` still
	 * verifies, so rotating `APP_KEY` doesn't break the links already sent.
	 */
	readonly verify: (token: string) => Effect.Effect<TokenClaims<Purpose, Subject>, InvalidToken>;
}

/**
 * Declares a kind of signed token by its purpose, once, beside what issues
 * it. Tokens are signed with the App's `APP_KEY`; `issue` and `verify` die
 * without it.
 *
 * ```ts
 * export const PasswordReset = SignedToken.make("password-reset", { subject: UserId, ttl: "1 hour" });
 * const token = yield* PasswordReset.issue(user.id);
 * const { subject } = yield* PasswordReset.verify(token);
 * ```
 */
const make = <const Purpose extends string, S extends Schema.Codec<any, any>>(
	purpose: Purpose,
	options: { readonly subject: S; readonly ttl: DurationInput },
): SignedToken<Purpose, S["Type"]> => {
	const ttl = Duration.fromInputUnsafe(options.ttl);
	const encode = Schema.encodeSync(options.subject);
	return {
		purpose,
		ttl,
		issue: (subject) =>
			Effect.gen(function* () {
				const encoded = yield* Effect.sync(() => encode(subject));
				const [key] = yield* appKeys;
				return yield* sign(purpose, encoded, key!, ttl);
			}),
		verify: (token) =>
			Effect.flatMap(appKeys, (keys) => check(token, keys, purpose, options.subject)),
	};
};

/** Signed, expiring tokens for links: email verification, password reset, invites. */
export const SignedToken = { make } as const;

type Secret = string | Redacted.Redacted<string>;

const secretKey = (secret: Secret) => {
	const raw = Redacted.isRedacted(secret) ? Redacted.value(secret) : secret;
	if (raw.length < MIN_KEY_LENGTH)
		throw new RangeError(`Token keys need at least ${MIN_KEY_LENGTH} characters`);
	return encoder.encode(raw);
};

/**
 * Internal: a SignedToken under a secret the caller holds instead of
 * `APP_KEY`, such as the Observe dashboard's cookie, keyed by its token.
 */
export const secretToken = <const Purpose extends string>(
	purpose: Purpose,
	options: { readonly ttl: DurationInput },
) => {
	const ttl = Duration.fromInputUnsafe(options.ttl);
	return {
		issue: (subject: string, secret: Secret): Effect.Effect<string> =>
			Effect.suspend(() => sign(purpose, subject, secretKey(secret), ttl)),
		verify: (
			token: string,
			secret: Secret | readonly Secret[],
		): Effect.Effect<TokenClaims<Purpose>, InvalidToken> =>
			Effect.suspend(() =>
				check(
					token,
					(Array.isArray(secret) ? secret : [secret as Secret]).map(secretKey),
					purpose,
					Schema.String,
				),
			),
	};
};
