// Exceptions: errors grouped by type, message and frame, from servers and
// browsers. A group opens to its stack and last trace, and can be resolved or ignored.
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Head, UiSchema } from "effect/ui";
import { HtmlSubscription } from "effect/ui/html";
import { Page } from "spacefn/ui";

import { About, Exceptions, ExceptionStatus, SetExceptionStatus, Trace } from "../api.ts";
import { ago, count } from "../lib/format.ts";
import { frame, heading, table } from "../lib/layout.ts";
import { traceArgs, tracePanel } from "../lib/trace.ts";

const Message = UiSchema.TaggedEnum({
	PickedStatus: { status: ExceptionStatus },
	Picked: { fingerprint: Schema.String, traceId: Schema.NullOr(Schema.String) },
	Closed: {},
	Marked: { fingerprint: Schema.String, status: ExceptionStatus },
	Failed: {},
});

const tabs = [
	{ status: "open", label: "Open" },
	{ status: "resolved", label: "Resolved" },
	{ status: "ignored", label: "Ignored" },
] as const;

const actions = {
	open: [
		{ status: "resolved", label: "Resolve" },
		{ status: "ignored", label: "Ignore" },
	],
	resolved: [{ status: "open", label: "Reopen" }],
	ignored: [{ status: "open", label: "Reopen" }],
} as const;

export default Page.access("anyone")
	.model(
		Schema.Struct({
			status: ExceptionStatus,
			selected: Schema.NullOr(Schema.String),
			traceId: Schema.NullOr(Schema.String),
			failed: Schema.Boolean,
		}),
	)
	.message(Message)
	.queries({
		about: { query: About, args: () => ({}) },
		exceptions: { query: Exceptions, args: ($) => ({ status: $.model.status }) },
		trace: { query: Trace, args: ($) => traceArgs($.model.traceId) },
	})
	.make({
		init: () => ({ status: "open" as const, selected: null, traceId: null, failed: false }),
		update: {
			PickedStatus: ($, { status }) =>
				$.set({ status, selected: null, traceId: null, failed: false }),
			Picked: ($, { fingerprint, traceId }) =>
				$.evolve({ selected: () => fingerprint, traceId: () => traceId, failed: () => false }),
			Closed: ($) => $.evolve({ selected: () => null, traceId: () => null }),
			Marked: ($, { fingerprint, status }) =>
				$.evolve({ selected: () => null, traceId: () => null }).run(
					SetExceptionStatus.make({ fingerprint, status }).pipe(
						Command.match({
							onSuccess: () => Component.noop,
							onFailure: () => Message.Failed(),
						}),
					),
				),
			Failed: ($) => $.evolve({ failed: () => true }),
		},
		subscriptions: () => [
			HtmlSubscription.shortcuts([{ key: "Escape", message: Message.Closed() }]),
		],
		head: () => [Head.title("Exceptions")],
		view: (h, { status, selected, traceId, failed }) =>
			frame(
				h,
				{
					path: "/exceptions",
					dev: AsyncResult.getOrElse(h.queries.about, () => undefined)?.dev ?? false,
				},
				heading(h, "Exceptions", "Grouped by type, message and the frame they were thrown from."),
				h.div
					.attr("class", "ui-tabs-list")
					.attr("role", "tablist")
					.children(
						...tabs.map((tab) =>
							h.button
								.attr("type", "button")
								.attr("role", "tab")
								.attr("class", "ui-tabs-trigger")
								.attr("aria-selected", tab.status === status ? "true" : "false")
								.on("click", Message.PickedStatus({ status: tab.status }))
								.children(tab.label),
						),
					),
				failed ? h.p.attr("role", "alert").children("Couldn't change the exception.") : null,
				h.div.attr("class", traceId ? "split" : "").children(
					AsyncResult.match(h.queries.exceptions, {
						onInitial: () => h.p.attr("class", "empty").children("Loading…"),
						onFailure: () => h.p.attr("role", "alert").children("Couldn't load the exceptions."),
						onSuccess: ({ value }) => {
							const group = value.find((g) => g.fingerprint === selected);
							return h.div.children(
								table(
									h,
									["Exception", "App", "Count", "Last seen", "First seen"],
									value.map((g) =>
										h.tr
											.attr("class", "ui-table-row")
											.attr("aria-selected", g.fingerprint === selected ? "true" : undefined)
											.children(
												h.td.attr("class", "ui-table-cell").children(
													h.button
														.attr("type", "button")
														.attr("class", "row-link")
														.on(
															"click",
															Message.Picked({
																fingerprint: g.fingerprint,
																traceId: g.lastTraceId,
															}),
														)
														.children(h.strong.children(g.type), " ", g.message),
													g.frame
														? h.div.attr("class", "note").children(h.code.children(g.frame))
														: null,
												),
												h.td.attr("class", "ui-table-cell").children(g.app),
												h.td.attr("class", "ui-table-cell num").children(count(g.count)),
												h.td.attr("class", "ui-table-cell num").children(ago(g.lastSeen)),
												h.td.attr("class", "ui-table-cell num").children(ago(g.firstSeen)),
											),
									),
									status === "open" ? "No open exceptions." : `No ${status} exceptions.`,
								),
								group
									? h.section.attr("class", "detail").children(
											h.div.attr("class", "actions").children(
												...actions[group.status].map((action) =>
													h.button
														.attr("type", "button")
														.attr("class", "ui-button")
														.attr("data-variant", "outline")
														.attr("data-size", "sm")
														.on(
															"click",
															Message.Marked({
																fingerprint: group.fingerprint,
																status: action.status,
															}),
														)
														.children(action.label),
												),
											),
											group.lastUrl
												? h.p
														.attr("class", "note")
														.children("Last seen on ", h.code.children(group.lastUrl))
												: null,
											h.pre
												.attr("class", "stack")
												.children(group.stack ?? `${group.type}: ${group.message}`),
										)
									: null,
							);
						},
					}),
					tracePanel(h, traceId, h.queries.trace, Message.Closed()),
				),
			),
	});
