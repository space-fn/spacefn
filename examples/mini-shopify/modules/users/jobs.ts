import { Effect, Option, Schema } from "effect";
import { Job, Mail, Model } from "spacefn";

import { AppUrl, AuthMail, AuthSecret } from "#infra/auth.ts";

import { ResetPasswordMail, VerifyEmailMail } from "./mail.ts";
import { User } from "./models.ts";
import { PasswordReset, resetSubject, VerifyEmail, verifySubject } from "./tokens.ts";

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
			const token = yield* VerifyEmail.issue(subject, yield* AuthSecret);
			const link = `${yield* AppUrl}/verify-email/${token}`;
			yield* Mail.send(new VerifyEmailMail({ name: user.name, link }), { to: user.email });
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
			const token = yield* PasswordReset.issue(subject, yield* AuthSecret);
			const link = `${yield* AppUrl}/reset-password/${token}`;
			yield* Mail.send(new ResetPasswordMail({ name: user.name, link }), { to: user.email });
		}),
) {}
