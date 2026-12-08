// The signed tokens in the users module's mail links.
import { Effect, Schema } from "effect";
import { SignedToken } from "spacefn";

import type { User } from "./models.ts";

/** The token in the link that verifies a user's email. */
export const VerifyEmail = SignedToken.make("verify-email", {
	subject: Schema.String,
	ttl: "1 day",
});

/** The token in the link that sets a new password. */
export const PasswordReset = SignedToken.make("password-reset", {
	subject: Schema.String,
	ttl: "1 hour",
});

/** A subject of the user and a digest of `value`: the token is good while `value` stays the same. */
const boundTo = (user: User, value: string) =>
	Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))).pipe(
		Effect.map((digest) => {
			const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0"));
			return `${user.id}.${hex.join("").slice(0, 32)}`;
		}),
	);

/**
 * A verification token's subject: the user, and a digest of their email. It
 * verifies the address it was mailed to, not one the user changed to later.
 */
export const verifySubject = (user: User) => boundTo(user, user.email);

/**
 * A reset token's subject: the user, and a digest of their password hash. Setting a
 * new password changes the digest, so each reset link works once.
 */
export const resetSubject = (user: User) => boundTo(user, user.password);
