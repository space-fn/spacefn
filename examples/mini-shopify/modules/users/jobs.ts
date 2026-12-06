import { Effect, Option, Schema } from "effect";
import { Job, Mail, Model, SignedToken } from "spacefn";

import { AppUrl, AuthMail, AuthSecret } from "#infra/auth.ts";

import { ResetPasswordMail, VerifyEmailMail } from "./mail.ts";
import { User } from "./models.ts";
import { PASSWORD_RESET, resetSubject, VERIFY_EMAIL, verifySubject } from "./tokens.ts";

const retries = {
	queue: AuthMail,
	tries: 5,
	backoff: ["10 seconds", "1 minute", "10 minutes"],
} as const;

/** Mails a new user the link that verifies their email. */
export class SendVerification extends Job.Class<SendVerification>("SendVerification")(
	{ user: Model.ref(User) },
	retries,
	({ user }) =>
		Effect.gen(function* () {
			const subject = yield* verifySubject(user);
			const token = yield* SignedToken.sign(
				{ purpose: VERIFY_EMAIL, subject },
				yield* AuthSecret,
				"1 day",
			);
			const link = `${yield* AppUrl}/verify-email/${token}`;
			yield* Mail.send(new VerifyEmailMail({ to: user.email, name: user.name, link }));
		}),
) {}

/**
 * Mails the account with this email, if there is one, a link to set a new password.
 * The Job looks the account up, not the request, so the request does the same work
 * and takes as long whether the email has an account or not.
 */
export class SendPasswordReset extends Job.Class<SendPasswordReset>("SendPasswordReset")(
	{ email: Schema.String },
	retries,
	({ email }) =>
		Effect.gen(function* () {
			const found = yield* User.query().where(User.columns.email.eq(email)).first();
			if (Option.isNone(found)) return;
			const user = found.value;
			const subject = yield* resetSubject(user);
			const token = yield* SignedToken.sign(
				{ purpose: PASSWORD_RESET, subject },
				yield* AuthSecret,
				"1 hour",
			);
			const link = `${yield* AppUrl}/reset-password/${token}`;
			yield* Mail.send(new ResetPasswordMail({ to: user.email, name: user.name, link }));
		}),
) {}
