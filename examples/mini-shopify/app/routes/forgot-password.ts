// Asking for a password-reset link at /forgot-password. It says the same whether or not the
// email has an account, so the page can't be used to find out who does.
import { Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Page } from "spacefn/ui";

import { ForgotPassword } from "#modules/users/api.ts";

const Message = UiSchema.TaggedEnum({
	UpdatedEmail: { value: Schema.String },
	Submitted: {},
	Sent: {},
	Failed: {},
});

export default Page.model(
	Schema.Struct({ email: Schema.String, sending: Schema.Boolean, notice: Schema.String }),
)
	.message(Message)
	.make({
		init: () => ({ email: "", sending: false, notice: "" }),
		update: {
			UpdatedEmail: ($, { value }) => $.set({ ...$.model, email: value }),
			Submitted: ($) =>
				$.model.sending
					? $.model
					: $.set({ ...$.model, sending: true, notice: "" }).run(
							ForgotPassword.make({ email: $.model.email }).pipe(
								Command.match({
									onSuccess: () => Message.Sent(),
									onFailure: () => Message.Failed(),
								}),
							),
						),
			Sent: ($) =>
				$.set({
					...$.model,
					sending: false,
					notice: "If that email has an account, a link to reset its password is on its way.",
				}),
			Failed: ($) =>
				$.set({
					...$.model,
					sending: false,
					notice: "Couldn't send it. Try again in a few minutes.",
				}),
		},
		view: (h, { email, sending, notice }) =>
			h.main.children(
				h.h1.children("Reset your password"),
				h.form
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
						h.button.attr("type", "submit").disabled(sending).children("Send me a link"),
					),
				notice ? h.p.attr("role", "status").children(notice) : null,
				h.p.children(h.a.attr("href", "/login").children("Back to sign in")),
			),
	});
