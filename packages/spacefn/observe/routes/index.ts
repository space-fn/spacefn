// Overview: each App's request rate, errors and latency, and the busiest names.
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Head, UiSchema } from "effect/ui";
import { Page } from "spacefn/ui";

import { About, Overview } from "../api.ts";
import { count, ms, percent, perMinute } from "../lib/format.ts";
import { keys } from "../lib/keys.ts";
import { frame, heading, table } from "../lib/layout.ts";

const Message = UiSchema.TaggedEnum({ PickedHours: { hours: Schema.Number } });

export default Page.access("anyone")
	.model(Schema.Struct({ hours: Schema.Number }))
	.message(Message)
	.queries({
		about: { query: About, args: () => ({}) },
		overview: { query: Overview, args: ($) => ({ hours: $.model.hours }) },
	})
	.make({
		init: () => ({ hours: 1 }),
		update: { PickedHours: ($, { hours }) => $.set({ hours }) },
		subscriptions: () => [keys((hours) => Message.PickedHours({ hours }))],
		head: () => [Head.title("Overview")],
		view: (h, { hours }) => {
			const about = AsyncResult.getOrElse(h.queries.about, () => undefined);
			return frame(
				h,
				{
					path: "/",
					dev: about?.dev ?? false,
					hours,
					onHours: (hours) => Message.PickedHours({ hours }),
				},
				heading(
					h,
					"Overview",
					about &&
						`${about.platform} · ${about.store} · sampling ${percent(about.sample, 1)}${about.dev ? " · space dev" : ""}`,
				),
				about?.token
					? h.form
							.attr("method", "post")
							.attr("action", "/logout")
							.children(
								h.button
									.attr("type", "submit")
									.attr("class", "ui-button")
									.attr("data-variant", "outline")
									.attr("data-size", "sm")
									.children("Sign out"),
							)
					: null,
				AsyncResult.match(h.queries.overview, {
					onInitial: () => h.p.attr("class", "empty").children("Loading…"),
					onFailure: () => h.p.attr("role", "alert").children("Couldn't load the overview."),
					onSuccess: ({ value }) => {
						const requests = value.apps.reduce((n, a) => n + a.count, 0);
						const errors = value.apps.reduce((n, a) => n + a.errors, 0);
						const peak = Math.max(1, ...value.hours.map((x) => x.count));
						return h.div.children(
							h.div
								.attr("class", "tiles")
								.children(
									h.div.children(h.span.children("Requests"), h.strong.children(count(requests))),
									h.div.children(
										h.span.children("Per minute"),
										h.strong.children(perMinute(requests, hours)),
									),
									h.div.children(
										h.span.children("Errors"),
										h.strong.attr("class", errors ? "bad" : "").children(percent(errors, requests)),
									),
									h.a
										.attr("href", "/exceptions")
										.children(
											h.span.children("Open exceptions"),
											h.strong
												.attr("class", value.openExceptions ? "bad" : "")
												.children(count(value.openExceptions)),
										),
								),
							value.hours.length > 1
								? h.div
										.attr("class", "bars")
										.attr("aria-label", "Requests by hour")
										.children(
											...value.hours.map((x) =>
												h.span
													.attr("title", `${count(x.count)} requests, ${count(x.errors)} errors`)
													.style({ height: `${(100 * x.count) / peak}%` })
													.children(
														h.span
															.attr("class", "errors")
															.style({ height: `${(100 * x.errors) / Math.max(1, x.count)}%` }),
													),
											),
										)
								: null,
							h.h2.children("Apps"),
							table(
								h,
								["App", "Requests", "/min", "Errors", "p50", "p95", "p99"],
								value.apps.map((app) =>
									h.tr
										.attr("class", "ui-table-row")
										.children(
											h.td.attr("class", "ui-table-cell").children(app.app),
											h.td.attr("class", "ui-table-cell num").children(count(app.count)),
											h.td.attr("class", "ui-table-cell num").children(perMinute(app.count, hours)),
											h.td
												.attr("class", `ui-table-cell ${app.errors ? "num bad" : "num"}`)
												.children(percent(app.errors, app.count)),
											h.td.attr("class", "ui-table-cell num").children(ms(app.p50)),
											h.td.attr("class", "ui-table-cell num").children(ms(app.p95)),
											h.td.attr("class", "ui-table-cell num").children(ms(app.p99)),
										),
								),
								"No requests yet. Apps report here once their `uses` lists Observe.",
							),
							h.h2.children("Busiest"),
							table(
								h,
								["Name", "App", "Count", "Errors", "p50", "p95", "p99"],
								value.names.map((row) =>
									h.tr
										.attr("class", "ui-table-row")
										.children(
											h.td.attr("class", "ui-table-cell").children(h.code.children(row.name)),
											h.td.attr("class", "ui-table-cell").children(row.app),
											h.td.attr("class", "ui-table-cell num").children(count(row.count)),
											h.td
												.attr("class", `ui-table-cell ${row.errors ? "num bad" : "num"}`)
												.children(count(row.errors)),
											h.td.attr("class", "ui-table-cell num").children(ms(row.p50)),
											h.td.attr("class", "ui-table-cell num").children(ms(row.p95)),
											h.td.attr("class", "ui-table-cell num").children(ms(row.p99)),
										),
								),
							),
						);
					},
				}),
			);
		},
	});
