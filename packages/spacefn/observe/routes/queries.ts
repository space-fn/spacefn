// Queries: the SQL that took the most time, and statements run over and over
// in one request (N+1s), each opening the trace it ran in.
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Head, UiSchema } from "effect/ui";
import { Page } from "spacefn/ui";

import { About, SqlQueries, Trace } from "../api.ts";
import { clock, count, ms } from "../lib/format.ts";
import { keys } from "../lib/keys.ts";
import { frame, heading, table } from "../lib/layout.ts";
import { traceArgs, tracePanel } from "../lib/trace.ts";

const Message = UiSchema.TaggedEnum({
	PickedHours: { hours: Schema.Number },
	Picked: { traceId: Schema.String },
	Closed: {},
});

const pick = (hours: number) => Message.PickedHours({ hours });

export default Page.access("anyone")
	.model(Schema.Struct({ hours: Schema.Number, selected: Schema.NullOr(Schema.String) }))
	.message(Message)
	.queries({
		about: { query: About, args: () => ({}) },
		sql: { query: SqlQueries, args: ($) => ({ hours: $.model.hours }) },
		trace: { query: Trace, args: ($) => traceArgs($.model.selected) },
	})
	.make({
		init: () => ({ hours: 1, selected: null }),
		update: {
			PickedHours: ($, { hours }) => $.evolve({ hours: () => hours }),
			Picked: ($, { traceId }) => $.evolve({ selected: () => traceId }),
			Closed: ($) => $.evolve({ selected: () => null }),
		},
		subscriptions: () => [keys(pick, Message.Closed())],
		head: () => [Head.title("Queries")],
		view: (h, { hours, selected }) =>
			frame(
				h,
				{
					path: "/queries",
					dev: AsyncResult.getOrElse(h.queries.about, () => undefined)?.dev ?? false,
					hours,
					onHours: pick,
				},
				heading(
					h,
					"Queries",
					"SQL by total time, and the same statement run many times in one request.",
				),
				h.div.attr("class", selected ? "split" : "").children(
					AsyncResult.match(h.queries.sql, {
						onInitial: () => h.p.attr("class", "empty").children("Loading…"),
						onFailure: () => h.p.attr("role", "alert").children("Couldn't load the queries."),
						onSuccess: ({ value }) =>
							h.div.children(
								value.coversFrom === null
									? null
									: h.p
											.attr("class", "note")
											.attr("role", "status")
											.children(
												`Too many rows to read them all: this covers only from ${clock(value.coversFrom)}.`,
											),
								h.h2.children("N+1"),
								table(
									h,
									["Statement", "Times", "In"],
									value.repeated.map((r) =>
										h.tr
											.attr("class", "ui-table-row")
											.attr("aria-selected", r.traceId === selected ? "true" : undefined)
											.children(
												h.td.attr("class", "ui-table-cell").children(
													h.button
														.attr("type", "button")
														.attr("class", "row-link")
														.on("click", Message.Picked({ traceId: r.traceId }))
														.children(h.code.children(r.statement)),
												),
												h.td.attr("class", "ui-table-cell num bad").children(count(r.times)),
												h.td.attr("class", "ui-table-cell").children(r.request),
											),
									),
									"No statement ran 5 or more times in one request.",
								),
								h.h2.children("Slowest"),
								table(
									h,
									["Statement", "Count", "Errors", "Avg", "Max", "Total"],
									value.slowest.map((s) =>
										h.tr
											.attr("class", "ui-table-row")
											.children(
												h.td.attr("class", "ui-table-cell").children(h.code.children(s.statement)),
												h.td.attr("class", "ui-table-cell num").children(count(s.count)),
												h.td
													.attr("class", `ui-table-cell ${s.errors ? "num bad" : "num"}`)
													.children(count(s.errors)),
												h.td.attr("class", "ui-table-cell num").children(ms(s.avg)),
												h.td.attr("class", "ui-table-cell num").children(ms(s.max)),
												h.td.attr("class", "ui-table-cell num").children(ms(s.total)),
											),
									),
								),
							),
					}),
					tracePanel(h, selected, h.queries.trace, Message.Closed()),
				),
			),
	});
