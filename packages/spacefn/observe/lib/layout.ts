// The frame every screen shares: the navigation, with an access key for each
// screen, the time window, and the screen's own content.
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { screens, windows } from "./screens.ts";

export interface Frame<Msg> {
	/** The screen's path, marked current in the navigation. */
	readonly path: string;
	/** Whether this is `space dev`: dev-only screens show only then. */
	readonly dev: boolean;
	/** The window the screen looks back over, when it has one. */
	readonly hours?: number;
	readonly onHours?: (hours: number) => Msg;
}

/** The navigation, the window picker and `content`. */
export const frame = <Msg>(
	h: Html.Tags<Msg>,
	options: Frame<Msg>,
	...content: View.Children<Msg>
) =>
	h.div.attr("class", "frame").children(
		h.nav.attr("aria-label", "Screens").children(
			h.a.attr("class", "brand").attr("href", "/").children("Observe"),
			...screens
				.filter((screen) => options.dev || !screen.devOnly)
				.map((screen) =>
					h.a
						.attr("href", screen.path)
						.attr("accesskey", screen.key)
						.attr("title", `${screen.label} (Alt+${screen.key.toUpperCase()})`)
						.attr("aria-current", screen.path === options.path ? "page" : undefined)
						.children(screen.label),
				),
		),
		h.main.children(
			options.hours !== undefined && options.onHours
				? h.div
						.attr("class", "windows")
						.attr("role", "group")
						.attr("aria-label", "Window")
						.children(
							...windows.map(({ hours, label }) =>
								h.button
									.attr("type", "button")
									.attr("class", "ui-toggle")
									.attr("data-size", "sm")
									.attr("aria-pressed", hours === options.hours ? "true" : "false")
									.on("click", options.onHours!(hours))
									.children(label),
							),
						)
				: null,
			...content,
		),
	);

/** A table with a header row, or a quiet line when `rows` is empty. */
export const table = <Msg>(
	h: Html.Tags<Msg>,
	headers: readonly string[],
	rows: readonly View.Content<Msg>[],
	empty = "Nothing yet in this window.",
) =>
	rows.length === 0
		? h.p.attr("class", "empty").children(empty)
		: h.div
				.attr("class", "ui-table-container")
				.children(
					h.table
						.attr("class", "ui-table")
						.children(
							h.thead.children(
								h.tr
									.attr("class", "ui-table-row")
									.children(
										...headers.map((header) =>
											h.th.attr("class", "ui-table-head").children(header),
										),
									),
							),
							h.tbody.attr("class", "ui-table-body").children(...rows),
						),
				);

/** A screen's heading and a short line under it. */
export const heading = <Msg>(h: Html.Tags<Msg>, title: string, note?: string) =>
	h.header.children(h.h1.children(title), note ? h.p.attr("class", "note").children(note) : null);
