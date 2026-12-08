// Metrics: every metric an App sends, its latest value and a sparkline.
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Head, UiSchema } from "effect/ui";
import { Page } from "spacefn/ui";

import { About, Metrics } from "../api.ts";
import { clock } from "../lib/format.ts";
import { keys } from "../lib/keys.ts";
import { frame, heading, table } from "../lib/layout.ts";

const Message = UiSchema.TaggedEnum({ PickedHours: { hours: Schema.Number } });

const pick = (hours: number) => Message.PickedHours({ hours });

/** At most this many bars in a sparkline: later points win. */
const BARS = 60;

const number = (value: number) =>
	Math.abs(value) >= 1000 || Number.isInteger(value)
		? Math.round(value).toLocaleString("en")
		: value.toFixed(2);

export default Page.access("anyone")
	.model(Schema.Struct({ hours: Schema.Number }))
	.message(Message)
	.queries({
		about: { query: About, args: () => ({}) },
		metrics: { query: Metrics, args: ($) => ({ hours: $.model.hours }) },
	})
	.make({
		init: () => ({ hours: 1 }),
		update: { PickedHours: ($, { hours }) => $.set({ hours }) },
		subscriptions: () => [keys(pick)],
		head: () => [Head.title("Metrics")],
		view: (h, { hours }) =>
			frame(
				h,
				{
					path: "/metrics",
					dev: AsyncResult.getOrElse(h.queries.about, () => undefined)?.dev ?? false,
					hours,
					onHours: pick,
				},
				heading(h, "Metrics", "Counters, gauges and histogram means, as the Apps send them."),
				AsyncResult.match(h.queries.metrics, {
					onInitial: () => h.p.attr("class", "empty").children("Loading…"),
					onFailure: () => h.p.attr("role", "alert").children("Couldn't load the metrics."),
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
							table(
								h,
								["Metric", "Attributes", "App", "Kind", "Last", "Over the window"],
								value.series.map((metric) => {
									const points = metric.points.slice(-BARS);
									const peak = Math.max(...points.map((p) => Math.abs(p.value)), 1e-9);
									return h.tr.attr("class", "ui-table-row").children(
										h.td.attr("class", "ui-table-cell").children(h.code.children(metric.name)),
										h.td.attr("class", "ui-table-cell").children(metric.labels),
										h.td.attr("class", "ui-table-cell").children(metric.app),
										h.td.attr("class", "ui-table-cell").children(metric.kind),
										h.td.attr("class", "ui-table-cell num").children(number(metric.last)),
										h.td.attr("class", "ui-table-cell").children(
											h.span.attr("class", "spark").children(
												...points.map((p) =>
													h.span.attr("title", `${clock(p.time)}: ${number(p.value)}`).style({
														height: `${Math.max(4, (100 * Math.abs(p.value)) / peak)}%`,
													}),
												),
											),
										),
									);
								}),
							),
						),
				}),
			),
	});
