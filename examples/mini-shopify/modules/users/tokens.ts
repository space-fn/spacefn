// The signed tokens in the users module's mail links.
import { Effect } from "effect";

import type { User } from "./models.ts";

export const VERIFY_EMAIL = "verify-email";
export const PASSWORD_RESET = "password-reset";

/** A verification token's subject: the user. */
export const verifySubject = (user: User) => String(user.id);

/**
 * A reset token's subject: the user, and a digest of their password hash. Setting a
 * new password changes the digest, so each reset link works once.
 */
export const resetSubject = (user: User) =>
	Effect.promise(() =>
		crypto.subtle.digest("SHA-256", new TextEncoder().encode(user.password)),
	).pipe(
		Effect.map((digest) => {
			const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0"));
			return `${user.id}.${hex.join("").slice(0, 32)}`;
		}),
	);
