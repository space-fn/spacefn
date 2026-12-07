// A trace as a waterfall: each span a row, indented under its parent, its bar
// placed in the trace's time. A row opens to its attributes; the trace's logs follow.
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import type { Log, Span } from "../api.ts";
import { clock, ms } from "./format.ts";

/** The spans in tree order, each with its depth. */
export const tree = (spans: readonly Span[]) => {
	const ids = new Set(spans.map((span) => span.spanId));
	const children = new Map<string | null, Span[]>();
	for (const span of spans) {
		const parent = span.parentId && ids.has(span.parentId) ? span.parentId : null;
		children.set(parent, [...(children.get(parent) ?? []), span]);
	}
	const rows: { span: Span; depth: number }[] = [];
	const walk = (parent: string | null, depth: number) => {
		for (const span of (children.get(parent) ?? []).toSorted((a, b) => a.start - b.start)) {
			rows.push({ span, depth });
			walk(span.spanId, depth + 1);
		}
	};
	walk(null, 0);
	return rows;
};

const pct = (value: number) => `${Math.max(0, Math.min(100, value)).toFixed(3)}%`;

const attributes = <Msg>(h: Html.Tags<Msg>, values: Span["attributes"]) =>
	h.dl.children(
		...Object.entries(values).flatMap(([key, value]) => [
			h.dt.children(key),
			h.dd.children(typeof value === "string" ? value : JSON.stringify(value)),
		]),
	);

export const waterfall = <Msg>(
	h: Html.Tags<Msg>,
	trace: { readonly spans: readonly Span[]; readonly logs: readonly Log[] },
): View.Content<Msg> => {
	if (trace.spans.length === 0)
		return h.p.attr("class", "empty").children("This trace has no spans, or they have expired.");
	const start = Math.min(...trace.spans.map((s) => s.start));
	const end = Math.max(...trace.spans.map((s) => s.start + s.duration));
	const total = Math.max(end - start, 0.001);
	return h.div.attr("class", "waterfall").children(
		h.p
			.attr("class", "note")
			.children(
				`${trace.spans.length} spans · ${ms(total)} · ${clock(start)} · `,
				h.code.children(trace.spans[0]!.traceId),
			),
		...tree(trace.spans).map(({ span, depth }) =>
			h.details.attr("class", span.error ? "span error" : "span").children(
				h.summary.children(
					h.span
						.attr("class", "name")
						.style({ "--depth": String(depth) })
						.attr("title", span.name)
						.children(span.name),
					h.span.attr("class", "lane").children(
						h.span.attr("class", "bar").style({
							left: pct(((span.start - start) / total) * 100),
							width: pct((span.duration / total) * 100),
						}),
					),
					h.span.attr("class", "num").children(ms(span.duration)),
				),
				span.error
					? h.pre
							.attr("class", "stack")
							.children(
								`${span.errorType ?? "Error"}: ${span.errorMessage ?? ""}\n${span.stack ?? ""}`,
							)
					: null,
				attributes(h, { app: span.app, ...span.attributes }),
			),
		),
		trace.logs.length
			? h.section.children(
					h.h3.children("Logs"),
					...trace.logs.map((log) =>
						h.p
							.attr("class", `log ${log.level.toLowerCase()}`)
							.children(
								h.span.attr("class", "num").children(clock(log.time)),
								h.span.attr("class", "level").children(log.level),
								log.message,
							),
					),
				)
			: null,
	);
};
