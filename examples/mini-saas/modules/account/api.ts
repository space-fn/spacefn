// The account page's two-factor sign-in and API tokens, and the sign-in's second step.
import { Schema } from "effect";
import { BadRequest, NotFound, Unauthorized } from "spacefn/errors";
import { Command, Query } from "spacefn/ui";

export const Ability = Schema.Literals(["issues:read", "issues:write"]);

/** Whether two-factor sign-in is on, and how many recovery codes are left. */
export const TwoFactorStatus = Query.make("TwoFactorStatus", {
	success: Schema.Struct({ on: Schema.Boolean, recoveryCodes: Schema.Number }),
	access: "authenticated",
	staleTime: "1 minute",
});

/** A new secret for the authenticator app. It's off until ConfirmTwoFactor. */
export const StartTwoFactor = Command.make("StartTwoFactor", {
	success: Schema.Struct({ secret: Schema.String, uri: Schema.String }),
	access: "authenticated",
});

/** Turns two-factor on with a code from the app, and answers the recovery codes, once. */
export const ConfirmTwoFactor = Command.make("ConfirmTwoFactor", {
	payload: { code: Schema.String },
	success: Schema.Struct({ recoveryCodes: Schema.Array(Schema.String) }),
	errors: [BadRequest],
	access: "authenticated",
	invalidates: () => [TwoFactorStatus],
});

export const DisableTwoFactor = Command.make("DisableTwoFactor", {
	payload: { code: Schema.String },
	errors: [BadRequest],
	access: "authenticated",
	invalidates: () => [TwoFactorStatus],
});

/**
 * The second step of signing in, with the `challenge` SignIn answered and a
 * code from the app or a recovery code.
 */
export const SignInTwoFactor = Command.make("SignInTwoFactor", {
	payload: { challenge: Schema.String, code: Schema.String },
	errors: [Unauthorized],
	access: "anyone",
});

export const TokenView = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	abilities: Schema.Array(Schema.String),
	lastUsedAt: Schema.NullOr(Schema.Number),
});

export const ListTokens = Query.make("ListTokens", {
	success: Schema.Array(TokenView),
	access: "authenticated",
	staleTime: "1 minute",
});

/** A token for /api/v1, shown once. */
export const CreateToken = Command.make("CreateToken", {
	payload: { name: Schema.NonEmptyString, abilities: Schema.Array(Ability) },
	success: Schema.Struct({ token: Schema.String }),
	access: "authenticated",
	invalidates: () => [ListTokens],
});

export const RevokeToken = Command.make("RevokeToken", {
	payload: { id: Schema.String },
	errors: [NotFound],
	access: "authenticated",
	invalidates: () => [ListTokens],
});
