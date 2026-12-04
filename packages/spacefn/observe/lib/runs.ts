// The Jobs and Schedule screens: a kind's names with their latency, then its
// latest runs, each opening its trace.
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Head, UiSchema } from "effect/ui";
import type { Page } from "spacefn/ui";

import { About, Runs, Trace } from "../api.ts";
import { ago, count, ms } from "./format.ts";
import { keys } from "./keys.ts";
import { frame, heading, table } from "./layout.ts";
import { traceArgs, tracePanel } from "./trace.ts";

type Kind = "Job" | "Schedule" | "Event";

const Message = UiSchema.TaggedEnum({
	PickedHours: { hours: Schema.Number },
	PickedKind: { kind: Schema.Literals(["Job", "Schedule", "Event"]) },
	Picked: { traceId: Schema.String },
	Closed: {},
});

const pick = (hours: number) => Message.PickedHours({ hours });

/**
 * A screen of `kinds`' runs, the first shown first. The route file passes
 * `Page`, so its import of `spacefn/ui` marks it a Page for `space gen`.
 */
export const runsPage = (
	page: typeof Page,
	options: {
		readonly path: string;
		readonly title: string;
		readonly note: string;
		readonly kinds: readonly [Kind, ...Kind[]];
	},
) =>
	page
		.access("anyone")
		.model(
			Schema.Struct({
				hours: Schema.Number,
				kind: Schema.Literals(["Job", "Schedule", "Event"]),
				selected: Schema.NullOr(Schema.String),
			}),
		)
		.message(Message)
		.queries({
			about: { query: About, args: () => ({}) },
			runs: { query: Runs, args: ($) => ({ hours: $.model.hours, kind: $.model.kind }) },
			trace: { query: Trace, args: ($) => traceArgs($.model.selected) },
		})
		.make({
			init: () => ({ hours: 24, kind: options.kinds[0], selected: null }),
			update: {
				PickedHours: ($, { hours }) => $.evolve({ hours: () => hours }),
				PickedKind: ($, { kind }) => $.evolve({ kind: () => kind, selected: () => null }),
				Picked: ($, { traceId }) => $.evolve({ selected: () => traceId }),
				Closed: ($) => $.evolve({ selected: () => null }),
			},
			subscriptions: () => [keys(pick, Message.Closed())],
			head: () => [Head.title(options.title)],
			view: (h, { hours, kind, selected }) =>
				frame(
					h,
					{
						path: options.path,
						dev: AsyncResult.getOrElse(h.queries.about, () => undefined)?.dev ?? false,
						hours,
						onHours: pick,
					},
					heading(h, options.title, options.note),
					options.kinds.length > 1
						? h.div
								.attr("class", "ui-tabs-list")
								.attr("role", "tablist")
								.children(
									...options.kinds.map((k) =>
										h.button
											.attr("type", "button")
											.attr("role", "tab")
											.attr("class", "ui-tabs-trigger")
											.attr("aria-selected", k === kind ? "true" : "false")
											.on("click", Message.PickedKind({ kind: k }))
											.children(`${k}s`),
									),
								)
						: null,
					h.div.attr("class", selected ? "split" : "").children(
						AsyncResult.match(h.queries.runs, {
							onInitial: () => h.p.attr("class", "empty").children("Loading…"),
							onFailure: () => h.p.attr("role", "alert").children("Couldn't load the runs."),
							onSuccess: ({ value }) =>
								h.div.children(
									table(
										h,
										["Name", "App", "Runs", "Failed", "p50", "p95", "p99"],
										value.summary.map((s) =>
											h.tr
												.attr("class", "ui-table-row")
												.children(
													h.td.attr("class", "ui-table-cell").children(h.code.children(s.name)),
													h.td.attr("class", "ui-table-cell").children(s.app),
													h.td.attr("class", "ui-table-cell num").children(count(s.count)),
													h.td
														.attr("class", `ui-table-cell ${s.errors ? "num bad" : "num"}`)
														.children(count(s.errors)),
													h.td.attr("class", "ui-table-cell num").children(ms(s.p50)),
													h.td.attr("class", "ui-table-cell num").children(ms(s.p95)),
													h.td.attr("class", "ui-table-cell num").children(ms(s.p99)),
												),
										),
										`No ${kind} runs in this window.`,
									),
									h.h2.children("Latest"),
									table(
										h,
										["When", "Run", "App", "Result", "Duration"],
										value.recent.map((span) =>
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
														.children(span.error ? (span.errorMessage ?? "failed") : "ok"),
													h.td.attr("class", "ui-table-cell num").children(ms(span.duration)),
												),
										),
									),
								),
						}),
						tracePanel(h, selected, h.queries.trace, Message.Closed()),
					),
				),
		});
