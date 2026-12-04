// Signing up, in and out, and resetting a password, as the pages see them. The browser
// imports this file too, so it only declares them: api.server.ts beside it implements them.
import { Schema } from "effect";
import { BadRequest, Command, Conflict, Query, Unauthorized } from "spacefn/ui";

const Email = Schema.String.pipe(Schema.check(Schema.isPattern(/^[^\s@]+@[^\s@]+$/)));

/** Who is signed in, or `null`. */
export const CurrentUser = Query.make("CurrentUser", {
	success: Schema.NullOr(Schema.Struct({ name: Schema.String, email: Schema.String })),
	access: "anyone",
	staleTime: "1 minute",
});

/** Signs in with an email and password. A wrong pair is Unauthorized, without saying which. */
export const SignIn = Command.make("SignIn", {
	payload: { email: Schema.String, password: Schema.String },
	errors: [Unauthorized],
	access: "anyone",
	invalidates: () => [CurrentUser],
});

/** Creates an account, mails a verification link and signs in. A taken email is a Conflict. */
export const SignUp = Command.make("SignUp", {
	payload: { name: Schema.NonEmptyString, email: Email, password: Schema.String },
	errors: [Conflict, BadRequest],
	access: "anyone",
	invalidates: () => [CurrentUser],
});

export const SignOut = Command.make("SignOut", {
	access: "anyone",
	invalidates: () => [CurrentUser],
});

/** Mails a password-reset link, if the email has an account. It succeeds either way. */
export const ForgotPassword = Command.make("ForgotPassword", {
	payload: { email: Schema.String },
	access: "anyone",
});

/** Sets a new password with the token from the reset mail, and signs in. */
export const ResetPassword = Command.make("ResetPassword", {
	payload: { token: Schema.String, password: Schema.String },
	errors: [BadRequest],
	access: "anyone",
	invalidates: () => [CurrentUser],
});
