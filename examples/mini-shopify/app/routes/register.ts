// Creating an account at /register. SignUp mails a link to verify the email, and signs in.
import { Redacted, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Page } from "spacefn/ui";

import { SignUp } from "#modules/users/api.ts";
import { Visit } from "#modules/users/visit.ts";

const Field = Schema.Literals(["name", "email"]);

// The password is Redacted, which keeps the page's state out of history.
const Message = UiSchema.TaggedEnum({
	UpdatedField: { field: Field, value: Schema.String },
	UpdatedPassword: { value: Schema.Redacted(Schema.String) },
	Submitted: {},
	SignedUp: {},
	Refused: { message: Schema.String },
});

export default Page.model(
	Schema.Struct({
		name: Schema.String,
		email: Schema.String,
		password: Schema.Redacted(Schema.String),
		sending: Schema.Boolean,
		alert: Schema.String,
	}),
)
	.message(Message)
	.make({
		init: () => ({ name: "", email: "", password: Redacted.make(""), sending: false, alert: "" }),
		update: {
			UpdatedField: ($, { field, value }) => $.set({ ...$.model, [field]: value }),
			UpdatedPassword: ($, { value }) => $.set({ ...$.model, password: value }),
			Submitted: ($) => {
				const { name, email, password, sending } = $.model;
				if (sending) return $.model;
				return $.set({ ...$.model, sending: true, alert: "" }).run(
					SignUp.make({ name, email, password: Redacted.value(password) }).pipe(
						Command.match({
							onSuccess: () => Message.SignedUp(),
							onFailure: (error) =>
								Message.Refused({
									message:
										error._tag === "FieldErrors"
											? "Give your name and an email address."
											: error.message,
								}),
						}),
					),
				);
			},
			SignedUp: ($) => $.run(Visit.make({ to: "/" })),
			Refused: ($, { message }) => $.set({ ...$.model, sending: false, alert: message }),
		},
		view: (h, { name, email, password, sending, alert }) =>
			h.main.children(
				h.h1.children("Create an account"),
				h.form
					.attr("novalidate", "")
					.on("submit", Message.Submitted())
					.children(
						h.label.children(
							"Name",
							h.input
								.attrs({ autocomplete: "name" })
								.value(name)
								.on("input", ({ value }) => Message.UpdatedField({ field: "name", value })),
						),
						h.label.children(
							"Email",
							h.input
								.attrs({ type: "email", autocomplete: "email" })
								.value(email)
								.on("input", ({ value }) => Message.UpdatedField({ field: "email", value })),
						),
						h.label.children(
							"Password, 12 characters or more",
							h.input
								.attrs({ type: "password", autocomplete: "new-password" })
								.value(Redacted.value(password))
								.on("input", ({ value }) =>
									Message.UpdatedPassword({ value: Redacted.make(value) }),
								),
						),
						h.button.attr("type", "submit").disabled(sending).children("Create account"),
					),
				alert ? h.p.attr("role", "alert").children(alert) : null,
				h.p.children("Have an account? ", h.a.attr("href", "/login").children("Sign in")),
			),
	});
