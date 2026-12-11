// Joining a workspace at /invite/:token, the link in the invite mail. Anyone may open
// it: a visitor is asked to sign in or sign up first, and comes back here after.
import { Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Head, UiSchema } from "effect/ui";
import { Page } from "spacefn/ui";
import { Ui } from "spacefn/ui/kit";

import { refusal } from "#lib/ui/refusal.ts";
import { CurrentUser } from "#modules/users/api.ts";
import { Visit, withTo } from "#modules/users/visit.ts";
import { AcceptInvite } from "#modules/workspaces/api.ts";

const Message = UiSchema.TaggedEnum({
	Accepted: {},
	Joined: { workspace: Schema.String },
	Refused: { message: Schema.String },
});

export default Page.params({ token: Schema.String })
	.model(Schema.Struct({ sending: Schema.Boolean, alert: Schema.String }))
	.message(Message)
	.queries({ me: { query: CurrentUser, args: () => ({}) } })
	.make({
		init: () => ({ sending: false, alert: "" }),
		update: {
			Accepted: ($) =>
				$.model.sending
					? $.model
					: $.set({ sending: true, alert: "" }).run(
							AcceptInvite.make({ token: $.props.params.token }).pipe(
								Command.match({
									onSuccess: ({ workspace }) => Message.Joined({ workspace }),
									onFailure: (error) => Message.Refused({ message: refusal(error) }),
								}),
							),
						),
			Joined: ($, { workspace }) => $.run(Visit.make({ to: `/w/${workspace}` })),
			Refused: ($, { message }) => $.set({ sending: false, alert: message }),
		},
		head: () => [Head.title("Join a workspace")],
		view: (h, { sending, alert }) => {
			const here = `/invite/${h.props.params.token}`;
			const me = Option.flatMap(AsyncResult.value(h.queries.me), Option.fromNullishOr);
			return h.main.children(
				Ui.card(h).children(
					Ui.cardHeader(h).children(
						Ui.cardTitle(h).children("You're invited"),
						Ui.cardDescription(h).children(
							Option.match(me, {
								onNone: () => "Sign in, or create an account with the email this invite went to.",
								onSome: (user) => `Join as ${user.name} (${user.email}).`,
							}),
						),
					),
					Ui.cardContent(h)
						.class("stack")
						.children(
							alert
								? Ui.alert(h, { variant: "destructive" }).children(Ui.alertTitle(h).children(alert))
								: null,
							Option.isSome(me)
								? Ui.button(h, {})
										.disabled(sending)
										.on("click", Message.Accepted())
										.children("Join the workspace")
								: h.div.class("toolbar").children(
										Ui.buttonLink(h, { href: withTo("/login", here) }).children("Sign in"),
										Ui.buttonLink(h, {
											href: withTo("/register", here),
											variant: "outline",
										}).children("Create an account"),
									),
						),
				),
			);
		},
	});
