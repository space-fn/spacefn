import { el, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";

export interface TraceSpan {
	readonly id: string;
	readonly parentId?: string;
	readonly name: string;
	/** Milliseconds from the trace's start. */
	readonly start: number;
	readonly duration: number;
	readonly status?: "ok" | "error";
	/** A link to the span's detail. */
	readonly href?: string;
}

/** The spans in tree order, each with its depth. */
export const traceRows = (
	spans: ReadonlyArray<TraceSpan>,
): Array<{ readonly span: TraceSpan; readonly depth: number }> => {
	const ids = new Set(spans.map((s) => s.id));
	const children = new Map<string | undefined, TraceSpan[]>();
	for (const span of spans) {
		const parent =
			span.parentId !== undefined && ids.has(span.parentId) ? span.parentId : undefined;
		children.set(parent, [...(children.get(parent) ?? []), span]);
	}
	const out: Array<{ span: TraceSpan; depth: number }> = [];
	const walk = (parent: string | undefined, depth: number) => {
		for (const span of [...(children.get(parent) ?? [])].sort((a, b) => a.start - b.start)) {
			out.push({ span, depth });
			walk(span.id, depth + 1);
		}
	};
	walk(undefined, 0);
	return out;
};

const ms = (n: number) =>
	n >= 1000 ? `${(n / 1000).toFixed(2)} s` : `${Math.round(n * 10) / 10} ms`;
const pct = (n: number) => `${Math.round(n * 10000) / 100}%`;

/** A trace's spans as a waterfall: one row each, its bar placed on a shared timeline. */
export const traceNode = (o: {
	readonly spans: ReadonlyArray<TraceSpan>;
	readonly label?: string;
}): Node => {
	const end = Math.max(1, ...o.spans.map((s) => s.start + s.duration));
	return el(
		"ol",
		{ class: "ui-trace", "aria-label": o.label ?? kitText("trace.label") },
		traceRows(o.spans).map(({ span, depth }) =>
			el(
				"li",
				{
					class: "ui-trace-row",
					"data-status": span.status === "error" ? "error" : undefined,
					style: `--depth: ${depth}; --start: ${pct(span.start / end)}; --width: ${pct(span.duration / end)}`,
				},
				el(
					span.href !== undefined ? "a" : "span",
					{ class: "ui-trace-name", href: span.href },
					span.name,
				),
				el("span", { class: "ui-trace-track" }, el("span", { class: "ui-trace-bar" })),
				el("span", { class: "ui-trace-duration" }, ms(span.duration)),
			),
		),
	);
};
