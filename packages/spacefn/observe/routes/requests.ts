// Requests: the latest Pages, Endpoints and RPC calls, each opening its trace.
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Head, UiSchema } from "effect/ui";
import { Page } from "spacefn/ui";

import { About, Requests, Trace, type Span } from "../api.ts";
import { ago, ms } from "../lib/format.ts";
import { keys } from "../lib/keys.ts";
import { frame, heading, table } from "../lib/layout.ts";
import { traceArgs, tracePanel } from "../lib/trace.ts";

const Message = UiSchema.TaggedEnum({
	PickedHours: { hours: Schema.Number },
	Searched: { value: Schema.String },
	ToggledErrors: { checked: Schema.Boolean },
	Picked: { traceId: Schema.String },
	Closed: {},
});

const pick = (hours: number) => Message.PickedHours({ hours });

/** The HTTP status the request answered, else whether it failed. */
const statusOf = (span: Span) => {
	const code = span.attributes["http.response.status_code"];
	return typeof code === "number" || typeof code === "string"
		? String(code)
		: span.error
			? "error"
			: "ok";
};

// `?search=` starts the filter, as the editor's "Open in Observe" links it.
export default Page.access("anyone")
	.search({ search: Schema.String })
	.model(
		Schema.Struct({
			hours: Schema.Number,
			search: Schema.String,
			errorsOnly: Schema.Boolean,
			selected: Schema.NullOr(Schema.String),
		}),
	)
	.message(Message)
	.queries({
		about: { query: About, args: () => ({}) },
		requests: {
			query: Requests,
			args: ($) => ({
				hours: $.model.hours,
				search: $.model.search,
				errorsOnly: $.model.errorsOnly,
			}),
		},
		trace: { query: Trace, args: ($) => traceArgs($.model.selected) },
	})
	.make({
		init: ($) => ({
			hours: 1,
			search: $.props.search.search ?? "",
			errorsOnly: false,
			selected: null,
		}),
		update: {
			PickedHours: ($, { hours }) => $.evolve({ hours: () => hours }),
			Searched: ($, { value }) => $.evolve({ search: () => value }),
			ToggledErrors: ($, { checked }) => $.evolve({ errorsOnly: () => checked }),
			Picked: ($, { traceId }) => $.evolve({ selected: () => traceId }),
			Closed: ($) => $.evolve({ selected: () => null }),
		},
		subscriptions: () => [keys(pick, Message.Closed())],
		head: () => [Head.title("Requests")],
		view: (h, { hours, search, errorsOnly, selected }) =>
			frame(
				h,
				{
					path: "/requests",
					dev: AsyncResult.getOrElse(h.queries.about, () => undefined)?.dev ?? false,
					hours,
					onHours: pick,
				},
				heading(
					h,
					"Requests",
					"Root spans of Pages, Endpoints and RPC calls. Pick one for its trace.",
				),
				h.div.attr("class", "filters").children(
					h.input
						.attr("type", "search")
						.attr("class", "ui-input")
						.attr("placeholder", "Filter by name")
						.attr("aria-label", "Filter by name")
						.value(search)
						.on("input", ({ value }) => Message.Searched({ value })),
					h.label.children(
						h.input
							.attr("type", "checkbox")
							.attr("class", "ui-checkbox")
							.checked(errorsOnly)
							.on("input", ({ checked }) => Message.ToggledErrors({ checked })),
						"Errors only",
					),
				),
				h.div.attr("class", selected ? "split" : "").children(
					AsyncResult.match(h.queries.requests, {
						onInitial: () => h.p.attr("class", "empty").children("Loading…"),
						onFailure: () => h.p.attr("role", "alert").children("Couldn't load the requests."),
						onSuccess: ({ value }) =>
							table(
								h,
								["When", "Request", "App", "Status", "Duration"],
								value.map((span) =>
									h.tr
										.attr("class", "ui-table-row")
										.attr("aria-selected", span.traceId === selected ? "true" : undefined)
										.children(
											h.td.attr("class", "ui-table-cell num").children(ago(span.start)),
											h.td.attr("class", "ui-table-cell").children(
												h.button
													.attr("type", "button")
													.attr("class", "row-link")
													.on("click", Message.Picked({ traceId: span.traceId }))
													.children(span.name),
											),
											h.td.attr("class", "ui-table-cell").children(span.app),
											h.td
												.attr("class", `ui-table-cell ${span.error ? "bad" : ""}`)
												.children(statusOf(span)),
											h.td.attr("class", "ui-table-cell num").children(ms(span.duration)),
										),
								),
							),
					}),
					tracePanel(h, selected, h.queries.trace, Message.Closed()),
				),
			),
	});
