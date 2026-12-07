// Logs: the latest log lines, filtered by text and level, each opening the
// trace it was written in.
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Head, UiSchema } from "effect/ui";
import { Page } from "spacefn/ui";

import { About, Logs, Trace } from "../api.ts";
import { clock } from "../lib/format.ts";
import { keys } from "../lib/keys.ts";
import { frame, heading, table } from "../lib/layout.ts";
import { traceArgs, tracePanel } from "../lib/trace.ts";

const Message = UiSchema.TaggedEnum({
	PickedHours: { hours: Schema.Number },
	Searched: { value: Schema.String },
	PickedLevel: { level: Schema.String },
	Picked: { traceId: Schema.String },
	Closed: {},
});

const pick = (hours: number) => Message.PickedHours({ hours });

const levels = ["", "DEBUG", "INFO", "WARN", "ERROR"];

export default Page.access("anyone")
	.model(
		Schema.Struct({
			hours: Schema.Number,
			search: Schema.String,
			level: Schema.String,
			selected: Schema.NullOr(Schema.String),
		}),
	)
	.message(Message)
	.queries({
		about: { query: About, args: () => ({}) },
		logs: {
			query: Logs,
			args: ($) => ({ hours: $.model.hours, search: $.model.search, level: $.model.level }),
		},
		trace: { query: Trace, args: ($) => traceArgs($.model.selected) },
	})
	.make({
		init: () => ({ hours: 1, search: "", level: "", selected: null }),
		update: {
			PickedHours: ($, { hours }) => $.evolve({ hours: () => hours }),
			Searched: ($, { value }) => $.evolve({ search: () => value }),
			PickedLevel: ($, { level }) => $.evolve({ level: () => level }),
			Picked: ($, { traceId }) => $.evolve({ selected: () => traceId }),
			Closed: ($) => $.evolve({ selected: () => null }),
		},
		subscriptions: () => [keys(pick, Message.Closed())],
		head: () => [Head.title("Logs")],
		view: (h, { hours, search, level, selected }) =>
			frame(
				h,
				{
					path: "/logs",
					dev: AsyncResult.getOrElse(h.queries.about, () => undefined)?.dev ?? false,
					hours,
					onHours: pick,
				},
				heading(h, "Logs", "Newest first. A line written inside a trace opens it."),
				h.div.attr("class", "filters").children(
					h.input
						.attr("type", "search")
						.attr("class", "ui-input")
						.attr("placeholder", "Filter by text")
						.attr("aria-label", "Filter by text")
						.value(search)
						.on("input", ({ value }) => Message.Searched({ value })),
					h.select
						.attr("class", "ui-select")
						.attr("aria-label", "Level")
						.value(level)
						.on("input", ({ value }) => Message.PickedLevel({ level: value }))
						.children(
							...levels.map((l) =>
								h.option.attr("value", l).children(l === "" ? "Any level" : `${l} and up`),
							),
						),
				),
				h.div.attr("class", selected ? "split" : "").children(
					AsyncResult.match(h.queries.logs, {
						onInitial: () => h.p.attr("class", "empty").children("Loading…"),
						onFailure: () => h.p.attr("role", "alert").children("Couldn't load the logs."),
						onSuccess: ({ value }) =>
							table(
								h,
								["Time", "Level", "App", "Message"],
								value.map((log) =>
									h.tr
										.attr("class", "ui-table-row")
										.attr(
											"aria-selected",
											log.traceId && log.traceId === selected ? "true" : undefined,
										)
										.children(
											h.td.attr("class", "ui-table-cell num").children(clock(log.time)),
											h.td
												.attr("class", `ui-table-cell level ${log.level.toLowerCase()}`)
												.children(log.level),
											h.td.attr("class", "ui-table-cell").children(log.app),
											h.td.attr("class", "ui-table-cell").children(
												log.traceId
													? h.button
															.attr("type", "button")
															.attr("class", "row-link")
															.on("click", Message.Picked({ traceId: log.traceId }))
															.children(log.message)
													: log.message,
											),
										),
								),
							),
					}),
					tracePanel(h, selected, h.queries.trace, Message.Closed()),
				),
			),
	});
