import { Schema } from "effect";
import { Mailable } from "spacefn";

const Link = { to: Schema.String, name: Schema.String, link: Schema.String };

/** The link that proves a new account's email is theirs. */
export class VerifyEmailMail extends Mailable.Class<VerifyEmailMail>("VerifyEmailMail")(Link, {
	subject: () => "Confirm your email",
	view: (h, mail) =>
		h.div([
			h.p(`Hi ${mail.name},`),
			h.p([
				"Confirm your email by opening ",
				h.a.attr("href", mail.link).children("this link"),
				".",
			]),
		]),
	text: (mail) => `Hi ${mail.name},\n\nConfirm your email by opening ${mail.link}`,
}) {}

/** A link to set a new password, good for an hour. */
export class ResetPasswordMail extends Mailable.Class<ResetPasswordMail>("ResetPasswordMail")(
	Link,
	{
		subject: () => "Reset your password",
		view: (h, mail) =>
			h.div([
				h.p(`Hi ${mail.name},`),
				h.p([
					"Set a new password by opening ",
					h.a.attr("href", mail.link).children("this link"),
					" within an hour.",
				]),
				h.p("If you didn't ask for it, ignore this mail: your password stays as it is."),
			]),
		text: (mail) =>
			`Hi ${mail.name},\n\nSet a new password within an hour at ${mail.link}\n\nIf you didn't ask for it, ignore this mail.`,
	},
) {}
