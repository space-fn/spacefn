// Creating an account at /register. Each field is checked as the user leaves it, with
// SignUp's own schema, and the email by SignUp's precheck on the server: is it taken?
// SignUp mails a link to verify the email, and signs in.
import { Option, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Form, Page } from "spacefn/ui";

import { SignUp } from "#modules/users/api.ts";
import { backTo, Visit, withTo } from "#modules/users/visit.ts";

const SignUpForm = Form.make(SignUp, {
	required: { name: "Enter your name", email: "Enter your email", password: "Pick a password" },
	precheck: ["email"],
});

const Field = Schema.Literals(["name", "email", "password"]);

const Message = UiSchema.TaggedEnum({
	Changed: { field: Field, value: Schema.String },
	Left: { field: Field },
	Submitted: {},
	SignedUp: {},
	Refused: { message: Schema.String },
});

export default Page.search({ to: Schema.String })
	.model(Schema.Struct({ form: SignUpForm.State, sending: Schema.Boolean, alert: Schema.String }))
	.message(Message)
	.queries({
		precheck: {
			query: SignUp.precheck,
			debounce: "300 millis",
			args: ({ model }) => SignUpForm.precheckArgs(model.form),
		},
	})
	.make({
		init: () => ({
			form: SignUpForm.init({ name: "", email: "", password: "" }),
			sending: false,
			alert: "",
		}),
		update: {
			Changed: ($, { field, value }) => $.evolve({ form: SignUpForm.change(field, value) }),
			Left: ($, { field }) => $.evolve({ form: SignUpForm.blur(field) }),
			Submitted: ($) => {
				const form = SignUpForm.submit($.model.form);
				return Option.match(SignUpForm.check(form, $.queries.precheck).value, {
					onNone: () => $.set({ ...$.model, form }),
					onSome: (payload) =>
						$.model.sending
							? $.model
							: $.set({ form, sending: true, alert: "" }).run(
									SignUp.make(payload).pipe(
										Command.match({
											onSuccess: () => Message.SignedUp(),
											onFailure: (error) =>
												Message.Refused({
													message:
														error._tag === "FieldErrors"
															? "Check the fields above."
															: error.message,
												}),
										}),
									),
								),
				});
			},
			SignedUp: ($) => $.run(Visit.make({ to: backTo($.props.search.to) })),
			Refused: ($, { message }) => $.set({ ...$.model, sending: false, alert: message }),
		},
		view: (h, { form, sending, alert }) => {
			const { fields } = SignUpForm.check(form, h.queries.precheck);
			const field = (
				name: typeof Field.Type,
				label: string,
				type: string,
				autocomplete: string,
			) => {
				const state = fields[name];
				return h.div.children(
					h.label.children(
						label,
						h.input
							.attrs({
								type,
								autocomplete,
								"aria-invalid": state._tag === "Invalid" ? "true" : undefined,
								"aria-describedby": h.id(`${name}-error`),
							})
							.value(state.value)
							.on("input", ({ value }) => Message.Changed({ field: name, value }))
							.on("blur", Message.Left({ field: name })),
					),
					h.p
						.attr("id", h.id(`${name}-error`))
						.children(
							state._tag === "Invalid"
								? state.errors[0]
								: state._tag === "Validating"
									? "Checking…"
									: null,
						),
				);
			};
			return h.main.children(
				h.h1.children("Create an account"),
				h.form
					.attr("novalidate", "")
					.on("submit", Message.Submitted())
					.children(
						field("name", "Name", "text", "name"),
						field("email", "Email", "email", "email"),
						field("password", "Password, 12 characters or more", "password", "new-password"),
						h.button.attr("type", "submit").disabled(sending).children("Create account"),
					),
				alert ? h.p.attr("role", "alert").children(alert) : null,
				h.p.children(
					"Have an account? ",
					h.a.attr("href", withTo("/login", h.props.search.to)).children("Sign in"),
				),
			);
		},
	});
