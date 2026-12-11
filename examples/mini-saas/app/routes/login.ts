// Signing in at /login, where `access: "authenticated"` sends visitors. SignIn sets the session
// cookie on its response; then the home page loads afresh. With two-factor on, SignIn
// answers a challenge instead, and a second form asks for the code.
import { Redacted, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Page } from "spacefn/ui";

import { refusal } from "#lib/ui/refusal.ts";
import { SignInTwoFactor } from "#modules/account/api.ts";
import { SignIn } from "#modules/users/api.ts";
import { backTo, Visit, withTo } from "#modules/users/visit.ts";

// The password is Redacted, which keeps the page's state out of history.
const Message = UiSchema.TaggedEnum({
	UpdatedEmail: { value: Schema.String },
	UpdatedPassword: { value: Schema.Redacted(Schema.String) },
	UpdatedCode: { value: Schema.String },
	Submitted: {},
	AskedCode: { challenge: Schema.String },
	SubmittedCode: {},
	SignedIn: {},
	Refused: { message: Schema.String },
});

export default Page.search({ to: Schema.String })
	.model(
		Schema.Struct({
			email: Schema.String,
			password: Schema.Redacted(Schema.String),
			// Set once the password was right and two-factor is on.
			challenge: Schema.NullOr(Schema.String),
			code: Schema.String,
			sending: Schema.Boolean,
			alert: Schema.String,
		}),
	)
	.message(Message)
	.make({
		init: () => ({
			email: "",
			password: Redacted.make(""),
			challenge: null,
			code: "",
			sending: false,
			alert: "",
		}),
		update: {
			UpdatedEmail: ($, { value }) => $.set({ ...$.model, email: value }),
			UpdatedPassword: ($, { value }) => $.set({ ...$.model, password: value }),
			UpdatedCode: ($, { value }) => $.set({ ...$.model, code: value }),
			Submitted: ($) =>
				$.model.sending
					? $.model
					: $.set({ ...$.model, sending: true, alert: "" }).run(
							SignIn.make({
								email: $.model.email,
								password: Redacted.value($.model.password),
							}).pipe(
								Command.match({
									onSuccess: ({ challenge }) =>
										challenge === null ? Message.SignedIn() : Message.AskedCode({ challenge }),
									onFailure: (error) =>
										Message.Refused({
											message: refusal(error, "Couldn't sign in"),
										}),
								}),
							),
						),
			AskedCode: ($, { challenge }) => $.set({ ...$.model, challenge, sending: false }),
			SubmittedCode: ($) =>
				$.model.sending || $.model.challenge === null
					? $.model
					: $.set({ ...$.model, sending: true, alert: "" }).run(
							SignInTwoFactor.make({ challenge: $.model.challenge, code: $.model.code }).pipe(
								Command.match({
									onSuccess: () => Message.SignedIn(),
									onFailure: (error) =>
										Message.Refused({ message: refusal(error, "Couldn't sign in") }),
								}),
							),
						),
			SignedIn: ($) => $.run(Visit.make({ to: backTo($.props.search.to) })),
			Refused: ($, { message }) => $.set({ ...$.model, sending: false, alert: message }),
		},
		view: (h, { email, password, challenge, code, sending, alert }) =>
			h.main.children(
				h.h1.children("Sign in"),
				challenge === null
					? null
					: h.form
							.attr("novalidate", "")
							.on("submit", Message.SubmittedCode())
							.children(
								h.label.children(
									"Code from your authenticator app, or a recovery code",
									h.input
										.attrs({ autocomplete: "one-time-code", inputmode: "numeric" })
										.value(code)
										.on("input", ({ value }) => Message.UpdatedCode({ value })),
								),
								h.button.attr("type", "submit").disabled(sending).children("Verify"),
							),
				challenge !== null
					? null
					: h.form
							.attr("novalidate", "")
							.on("submit", Message.Submitted())
							.children(
								h.label.children(
									"Email",
									h.input
										.attrs({ type: "email", autocomplete: "email" })
										.value(email)
										.on("input", ({ value }) => Message.UpdatedEmail({ value })),
								),
								h.label.children(
									"Password",
									h.input
										.attrs({ type: "password", autocomplete: "current-password" })
										.value(Redacted.value(password))
										.on("input", ({ value }) =>
											Message.UpdatedPassword({ value: Redacted.make(value) }),
										),
								),
								h.button.attr("type", "submit").disabled(sending).children("Sign in"),
							),
				alert ? h.p.attr("role", "alert").children(alert) : null,
				h.p.children(
					h.a.attr("href", "/forgot-password").children("Forgot your password?"),
					" · ",
					h.a.attr("href", withTo("/register", h.props.search.to)).children("Create an account"),
				),
			),
	});
