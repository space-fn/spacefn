// Mail: in `space dev`, the mail the Apps sent without a Mail driver, as it
// would arrive. Absent once deployed.
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Head, UiSchema } from "effect/ui";
import { HtmlSubscription } from "effect/ui/html";
import { Page } from "spacefn/ui";

import { About, Mails, SendTestMail } from "../api.ts";
import { ago, bytes } from "../lib/format.ts";
import { frame, heading, table } from "../lib/layout.ts";

const Field = Schema.Literals(["to", "from", "subject", "text"]);
type Field = typeof Field.Type;

const Message = UiSchema.TaggedEnum({
	Picked: { index: Schema.Number },
	Closed: {},
	Typed: { field: Field, value: Schema.String },
	Sent: {},
	Answered: { outcome: Schema.String },
});

const Test = Schema.Struct({
	to: Schema.String,
	from: Schema.String,
	subject: Schema.String,
	text: Schema.String,
});

const fields: readonly { readonly field: Field; readonly label: string; readonly type: string }[] =
	[
		{ field: "to", label: "To", type: "email" },
		{ field: "from", label: "From", type: "email" },
		{ field: "subject", label: "Subject", type: "text" },
		{ field: "text", label: "Text", type: "text" },
	];

export default Page.access("anyone")
	.model(
		Schema.Struct({
			selected: Schema.NullOr(Schema.Number),
			test: Test,
			outcome: Schema.NullOr(Schema.String),
		}),
	)
	.message(Message)
	.queries({
		about: { query: About, args: () => ({}) },
		mails: { query: Mails, args: () => ({}) },
	})
	.make({
		init: () => ({
			selected: null,
			test: { to: "", from: "someone@example.com", subject: "Hello", text: "A test mail." },
			outcome: null,
		}),
		update: {
			Picked: ($, { index }) => $.evolve({ selected: () => index }),
			Closed: ($) => $.evolve({ selected: () => null }),
			Typed: ($, { field, value }) => $.evolve({ test: (test) => ({ ...test, [field]: value }) }),
			Sent: ($) =>
				$.evolve({ outcome: () => "Sending…" }).run(
					SendTestMail.make($.model.test).pipe(
						Command.match({
							onSuccess: (outcome) => Message.Answered({ outcome }),
							onFailure: () => Message.Answered({ outcome: "The test mail wasn't sent." }),
						}),
					),
				),
			Answered: ($, { outcome }) => $.evolve({ outcome: () => outcome }),
		},
		subscriptions: () => [
			HtmlSubscription.shortcuts([{ key: "Escape", message: Message.Closed() }]),
		],
		head: () => [Head.title("Mail")],
		view: (h, { selected, test, outcome }) => {
			const dev = AsyncResult.getOrElse(h.queries.about, () => undefined)?.dev ?? false;
			return frame(
				h,
				{ path: "/mail", dev },
				heading(
					h,
					"Mail",
					"What the Apps sent without a Mail driver in `space dev`, newest first.",
				),
				dev
					? h.form
							.attr("class", "filters")
							.attr("aria-label", "Send a test mail to an Inbox")
							.on("submit", () => Message.Sent())
							.children(
								...fields.map(({ field, label, type }) =>
									h.input
										.attr("type", type)
										.attr("class", "ui-input")
										.attr("placeholder", label)
										.attr("aria-label", label)
										.attr("required", field === "to" || field === "from" ? "" : undefined)
										.value(test[field])
										.on("input", ({ value }) => Message.Typed({ field, value })),
								),
								h.button
									.attr("type", "submit")
									.attr("class", "ui-button")
									.attr("data-size", "sm")
									.children("Send to Inbox"),
								outcome ? h.span.attr("role", "status").children(outcome) : null,
							)
					: null,
				AsyncResult.match(h.queries.mails, {
					onInitial: () => h.p.attr("class", "empty").children("Loading…"),
					onFailure: () => h.p.attr("role", "alert").children("Couldn't load the mail."),
					onSuccess: ({ value }) => {
						const mail = selected === null ? undefined : value[selected];
						return h.div.attr("class", mail ? "split" : "").children(
							table(
								h,
								["When", "To", "Subject", "App"],
								value.map((m, index) =>
									h.tr
										.attr("class", "ui-table-row")
										.attr("aria-selected", index === selected ? "true" : undefined)
										.children(
											h.td.attr("class", "ui-table-cell num").children(ago(m.time)),
											h.td.attr("class", "ui-table-cell").children(m.to),
											h.td.attr("class", "ui-table-cell").children(
												h.button
													.attr("type", "button")
													.attr("class", "row-link")
													.on("click", Message.Picked({ index }))
													.children(m.subject || "(no subject)"),
											),
											h.td.attr("class", "ui-table-cell").children(m.app),
										),
								),
								dev ? "No mail yet." : "Mail previews are only kept in `space dev`.",
							),
							mail
								? h.aside
										.attr("class", "panel")
										.attr("aria-label", "Preview")
										.children(
											h.div
												.attr("class", "panel-head")
												.children(
													h.h2.children(mail.subject || "(no subject)"),
													h.button
														.attr("type", "button")
														.attr("class", "ui-button")
														.attr("data-variant", "ghost")
														.attr("data-size", "sm")
														.attr("title", "Close (Esc)")
														.on("click", Message.Closed())
														.children("Close"),
												),
											h.p
												.attr("class", "note")
												.children(mail.cc ? `To ${mail.to}, cc ${mail.cc}` : `To ${mail.to}`),
											mail.attachments.length > 0
												? h.ul
														.attr("class", "note")
														.attr("aria-label", "Attachments")
														.children(
															mail.attachments.map((a) =>
																h.li.children(`${a.filename} (${a.contentType}, ${bytes(a.size)})`),
															),
														)
												: null,
											h.iframe
												.attr("class", "preview")
												.attr("title", "Mail preview")
												.attr("sandbox", "")
												.attr("srcdoc", mail.html),
										)
								: null,
						);
					},
				}),
			);
		},
	});
