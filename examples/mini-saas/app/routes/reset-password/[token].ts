// Setting a new password at /reset-password/:token, the link in the reset mail. ResetPassword
// signs out every other session and signs in here.
import { Redacted, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Page } from "spacefn/ui";

import { refusal } from "#lib/ui/refusal.ts";
import { ResetPassword } from "#modules/users/api.ts";
import { Visit } from "#modules/users/visit.ts";

// The password is Redacted, which keeps the page's state out of history.
const Message = UiSchema.TaggedEnum({
	UpdatedPassword: { value: Schema.Redacted(Schema.String) },
	Submitted: {},
	Reset: {},
	Refused: { message: Schema.String },
});

export default Page.params({ token: Schema.String })
	.model(
		Schema.Struct({
			password: Schema.Redacted(Schema.String),
			sending: Schema.Boolean,
			alert: Schema.String,
		}),
	)
	.message(Message)
	.make({
		init: () => ({ password: Redacted.make(""), sending: false, alert: "" }),
		update: {
			UpdatedPassword: ($, { value }) => $.set({ ...$.model, password: value }),
			Submitted: ($) =>
				$.model.sending
					? $.model
					: $.set({ ...$.model, sending: true, alert: "" }).run(
							ResetPassword.make({
								token: $.props.params.token,
								password: Redacted.value($.model.password),
							}).pipe(
								Command.match({
									onSuccess: () => Message.Reset(),
									onFailure: (error) =>
										Message.Refused({
											message: error._tag === "FieldErrors" ? "Choose a password." : refusal(error),
										}),
								}),
							),
						),
			Reset: ($) => $.run(Visit.make({ to: "/" })),
			Refused: ($, { message }) => $.set({ ...$.model, sending: false, alert: message }),
		},
		view: (h, { password, sending, alert }) =>
			h.main.children(
				h.h1.children("Choose a new password"),
				h.form
					.attr("novalidate", "")
					.on("submit", Message.Submitted())
					.children(
						h.label.children(
							"New password, 12 characters or more",
							h.input
								.attrs({ type: "password", autocomplete: "new-password" })
								.value(Redacted.value(password))
								.on("input", ({ value }) =>
									Message.UpdatedPassword({ value: Redacted.make(value) }),
								),
						),
						h.button.attr("type", "submit").disabled(sending).children("Set password"),
					),
				alert ? h.p.attr("role", "alert").children(alert) : null,
				h.p.children(h.a.attr("href", "/forgot-password").children("Ask for a new link")),
			),
	});
