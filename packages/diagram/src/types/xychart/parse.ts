import { Result, Schema } from "effect";

import { ParseError } from "../../errors.ts";
import { fail, label, type Line, type Source } from "../../source.ts";
import { format, IGNORED, splitList, toNumber } from "../chart.ts";

export const SeriesKind = Schema.Literals(["bar", "line"]);
export type SeriesKind = typeof SeriesKind.Type;

export class Series extends Schema.Class<Series>("Series")({
	kind: SeriesKind,
	name: Schema.String,
	values: Schema.Array(Schema.Number),
}) {}

export class XyChart extends Schema.TaggedClass<XyChart>()("XyChart", {
	title: Schema.optionalKey(Schema.String),
	/** `horizontal`: categories run down the left and values along the bottom. */
	horizontal: Schema.Boolean,
	xTitle: Schema.String,
	/** One label per value; numbered from 1 when the x-axis names none. */
	categories: Schema.Array(Schema.String),
	yTitle: Schema.String,
	/** The value axis's range, when given; otherwise it fits the data. */
	min: Schema.optionalKey(Schema.Number),
	max: Schema.optionalKey(Schema.Number),
	series: Schema.Array(Series),
}) {}

type Parsed<T> = Result.Result<T, ParseError>;

/** Splits an axis's text into an optional title and what follows it. */
const titleOf = (text: string) => {
	const quoted = /^"([^"]*)"\s*(.*)$/.exec(text);
	if (quoted)
		return { title: label(quoted[1]!), rest: quoted[2]!, offset: text.length - quoted[2]!.length };
	const word = /^([^\s"[\d-][^\s]*)\s*(.*)$/.exec(text);
	if (word && !word[1]!.startsWith("-->"))
		return { title: label(word[1]!), rest: word[2]!, offset: text.length - word[2]!.length };
	return { title: "", rest: text, offset: 0 };
};

/** Reads `min --> max`. */
const range = (line: Line, text: string, offset: number): Parsed<{ min: number; max: number }> => {
	const m = /^(\S+)\s*-->\s*(\S+)$/.exec(text);
	if (!m) return fail(line, `Expected a range such as 0 --> 100, found "${text}"`, offset);
	const min = toNumber(m[1]!);
	const max = toNumber(m[2]!);
	if (min === undefined || max === undefined || max <= min)
		return fail(line, `Expected a range such as 0 --> 100, found "${text}"`, offset);
	return Result.succeed({ min, max });
};

/** Reads `[a, b, c]` as raw items with their columns. */
const list = (line: Line, text: string, offset: number) => {
	const m = /^\[(.*)\]$/.exec(text);
	if (!m) return fail(line, `Expected a list such as [1, 2, 3], found "${text}"`, offset);
	return Result.succeed(
		splitList(m[1]!).map((i) => ({ text: i.text, offset: offset + 1 + i.offset })),
	);
};

/** Parses Mermaid's `xychart-beta`: a title, two axes and `bar` / `line` series. */
export const parse = (source: Source): Parsed<XyChart> => {
	const [header, ...body] = source.lines;
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	const head = /^xychart(?:-beta)?(\s+horizontal|\s+vertical)?$/.exec(header.text);
	if (!head) return fail(header, "Expected `xychart-beta`, optionally followed by horizontal");
	let title = source.title;
	let xTitle = "";
	let categories: string[] | undefined;
	let xRange: { min: number; max: number } | undefined;
	let yTitle = "";
	let yRange: { min: number; max: number } | undefined;
	const series: Array<{ series: Series; line: Line }> = [];

	for (const line of body) {
		const text = line.text;
		if (IGNORED.test(text)) continue;
		const t = /^title\s+(.*)$/.exec(text);
		if (t) {
			title = label(t[1]!);
			continue;
		}
		const axis = /^([xy])-axis\b\s*(.*)$/.exec(text);
		if (axis) {
			const start = text.length - axis[2]!.length;
			const { title: name, rest, offset } = titleOf(axis[2]!);
			if (axis[1] === "x") {
				xTitle = name;
				if (rest.startsWith("[")) {
					const items = list(line, rest, start + offset);
					if (Result.isFailure(items)) return Result.fail(items.failure);
					categories = items.success.map((i) => label(i.text));
				} else if (rest) {
					const r = range(line, rest, start + offset);
					if (Result.isFailure(r)) return Result.fail(r.failure);
					xRange = r.success;
				}
			} else {
				yTitle = name;
				if (rest) {
					const r = range(line, rest, start + offset);
					if (Result.isFailure(r)) return Result.fail(r.failure);
					yRange = r.success;
				}
			}
			continue;
		}
		const s = /^(bar|line)\b\s*(.*)$/.exec(text);
		if (s) {
			const start = text.length - s[2]!.length;
			const quoted = /^"([^"]*)"\s*(.*)$/.exec(s[2]!);
			const name = quoted ? label(quoted[1]!) : "";
			const rest = quoted ? quoted[2]! : s[2]!;
			const items = list(line, rest, start + s[2]!.length - rest.length);
			if (Result.isFailure(items)) return Result.fail(items.failure);
			const values: number[] = [];
			for (const item of items.success) {
				const n = toNumber(item.text);
				if (n === undefined)
					return fail(line, `Expected a number, found "${item.text}"`, item.offset);
				values.push(n);
			}
			series.push({ series: new Series({ kind: s[1] as SeriesKind, name, values }), line });
			continue;
		}
		return fail(line, "Expected a title, x-axis, y-axis, bar or line");
	}

	if (!series.length) return fail(header, "An xychart needs at least one bar or line");
	const count = categories?.length ?? Math.max(...series.map((s) => s.series.values.length));
	for (const { series: s, line } of series)
		if (s.values.length !== count)
			return fail(
				line,
				`This ${s.kind} has ${s.values.length} values but the x-axis has ${count} categories`,
			);
	// A numeric x-axis spreads its range evenly over the values.
	const labels =
		categories ??
		Array.from({ length: count }, (_, i) =>
			xRange
				? format(xRange.min + (count > 1 ? (i * (xRange.max - xRange.min)) / (count - 1) : 0))
				: String(i + 1),
		);
	return Result.succeed(
		new XyChart({
			...(title ? { title } : {}),
			horizontal: head[1]?.trim() === "horizontal",
			xTitle,
			categories: labels,
			yTitle,
			...yRange,
			series: series.map((s) => s.series),
		}),
	);
};
