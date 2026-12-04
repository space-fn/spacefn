// The trace panel a screen opens beside its list when a row is picked.
import { AsyncResult } from "effect/reactivity";
import type { Html } from "effect/ui/html";

import type { Log, Span } from "../api.ts";
import { waterfall } from "./waterfall.ts";

type TraceResult = AsyncResult.AsyncResult<
	{ readonly spans: readonly Span[]; readonly logs: readonly Log[] },
	unknown
>;

/** The picked trace's waterfall, with a button that sends `close`; nothing when none is picked. */
export const tracePanel = <Msg>(
	h: Html.Tags<Msg>,
	traceId: string | null,
	result: TraceResult,
	close: Msg,
) =>
	traceId === null
		? null
		: h.aside
				.attr("class", "panel")
				.attr("aria-label", "Trace")
				.children(
					h.div
						.attr("class", "panel-head")
						.children(
							h.h2.children("Trace"),
							h.button
								.attr("type", "button")
								.attr("class", "ui-button")
								.attr("data-variant", "ghost")
								.attr("data-size", "sm")
								.attr("title", "Close (Esc)")
								.on("click", close)
								.children("Close"),
						),
					AsyncResult.match(result, {
						onInitial: () => h.p.attr("class", "empty").children("Loading…"),
						onFailure: () => h.p.attr("role", "alert").children("Couldn't load the trace."),
						onSuccess: ({ value }) => waterfall(h, value),
					}),
				);

/** The Trace query's args: none until a row is picked. */
export const traceArgs = (traceId: string | null) => (traceId === null ? undefined : { traceId });
