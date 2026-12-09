import { Result, Schema } from "effect";

import { ParseError } from "../../errors.ts";
import { fail, label, type Line, type Source } from "../../source.ts";
import { IGNORED, splitList, toNumber } from "../chart.ts";

export class RadarAxis extends Schema.Class<RadarAxis>("RadarAxis")({
	id: Schema.String,
	label: Schema.String,
}) {}

export class RadarCurve extends Schema.Class<RadarCurve>("RadarCurve")({
	label: Schema.String,
	/** One value per axis, in axis order. */
	values: Schema.Array(Schema.Number),
}) {}

export class Radar extends Schema.TaggedClass<Radar>()("Radar", {
	title: Schema.optionalKey(Schema.String),
	axes: Schema.Array(RadarAxis),
	curves: Schema.Array(RadarCurve),
	min: Schema.Number,
	max: Schema.optionalKey(Schema.Number),
	ticks: Schema.Number,
	graticule: Schema.Literals(["circle", "polygon"]),
	showLegend: Schema.Boolean,
}) {}

/** `id`, `id["Label"]`, then for a curve `{…}`; items separated by commas. */
const ENTRY = /\s*(\w+)\s*(?:\[\s*("[^"]*"|[^\]]*)\s*\])?\s*(?:\{([^}]*)\})?\s*(,|$)/y;

const entries = (text: string, from: number) => {
	const out: Array<{ id: string; label?: string; values?: string; offset: number }> = [];
	ENTRY.lastIndex = from;
	while (ENTRY.lastIndex < text.length) {
		const offset = ENTRY.lastIndex;
		const m = ENTRY.exec(text);
		if (!m) return { out, bad: offset };
		out.push({
			id: m[1]!,
			...(m[2] !== undefined ? { label: label(m[2]) } : {}),
			...(m[3] !== undefined ? { values: m[3] } : {}),
			offset: offset + (m[0].length - m[0].trimStart().length),
		});
		if (m[4] === "") break;
	}
	return { out, bad: undefined };
};

/** Parses Mermaid's `radar-beta`: axes, curves and the chart options. */
export const parse = (source: Source): Result.Result<Radar, ParseError> => {
	const [header, ...body] = source.lines;
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	if (!/^radar(-beta)?$/.test(header.text)) return fail(header, "Expected `radar-beta`");
	let title = source.title;
	const axes: RadarAxis[] = [];
	const curves: RadarCurve[] = [];
	let min = 0;
	let max: number | undefined;
	let ticks = 5;
	let graticule: "circle" | "polygon" = "circle";
	let showLegend = true;
	const number = (line: Line, text: string, offset: number) => {
		const n = toNumber(text);
		return n === undefined
			? fail(line, `Expected a number, found "${text.trim()}"`, offset)
			: Result.succeed(n);
	};
	for (const line of body) {
		const text = line.text;
		if (IGNORED.test(text)) continue;
		const word = /^(\w+)\s*/.exec(text);
		const rest = word ? text.slice(word[0].length) : "";
		const at = word ? word[0].length : 0;
		switch (word?.[1]) {
			case "title":
				title = label(rest);
				continue;
			case "max":
			case "min":
			case "ticks": {
				const n = number(line, rest, at);
				if (Result.isFailure(n)) return Result.fail(n.failure);
				if (word[1] === "max") max = n.success;
				else if (word[1] === "min") min = n.success;
				else if (Number.isInteger(n.success) && n.success > 0) ticks = n.success;
				else return fail(line, `Expected a whole number above zero, found "${rest}"`, at);
				continue;
			}
			case "graticule":
				if (rest !== "circle" && rest !== "polygon")
					return fail(line, "Expected `graticule circle` or `graticule polygon`", at);
				graticule = rest;
				continue;
			case "showLegend":
				if (rest !== "" && rest !== "true" && rest !== "false")
					return fail(line, "Expected `showLegend true` or `showLegend false`", at);
				showLegend = rest !== "false";
				continue;
			case "axis": {
				if (curves.length) return fail(line, "Declare every axis before the first curve");
				const { out, bad } = entries(text, at);
				if (bad !== undefined)
					return fail(line, 'Expected axes such as a["Speed"], b["Range"]', bad);
				for (const e of out) {
					if (e.values !== undefined) return fail(line, "An axis takes no values", e.offset);
					if (axes.some((a) => a.id === e.id))
						return fail(line, `The axis "${e.id}" is already declared`, e.offset);
					axes.push(new RadarAxis({ id: e.id, label: e.label ?? e.id }));
				}
				continue;
			}
			case "curve": {
				if (!axes.length) return fail(line, "Declare the axes before the curves");
				const { out, bad } = entries(text, at);
				if (bad !== undefined)
					return fail(line, 'Expected curves such as a["Alice"]{1, 2, 3}', bad);
				for (const e of out) {
					if (e.values === undefined)
						return fail(line, "Expected the curve's values in {…}", e.offset);
					const base = e.offset + text.slice(e.offset).indexOf("{") + 1;
					const items = splitList(e.values).filter((v) => v.text !== "");
					const keyed = items.some((v) => v.text.includes(":"));
					const values: number[] = keyed ? axes.map(() => Number.NaN) : [];
					for (const v of items) {
						const kv = keyed ? /^(\w+)\s*:\s*(.*)$/.exec(v.text) : undefined;
						if (keyed && !kv) return fail(line, "Expected axis: value", base + v.offset);
						const raw = kv ? kv[2]! : v.text;
						const n = number(line, raw, base + v.offset + (kv ? v.text.length - raw.length : 0));
						if (Result.isFailure(n)) return Result.fail(n.failure);
						if (!kv) {
							values.push(n.success);
							continue;
						}
						const k = axes.findIndex((a) => a.id === kv[1]);
						if (k < 0) return fail(line, `There is no axis "${kv[1]}"`, base + v.offset);
						values[k] = n.success;
					}
					const missing = values.findIndex((v) => Number.isNaN(v));
					if (keyed && missing >= 0)
						return fail(
							line,
							`The curve "${e.id}" has no value for "${axes[missing]!.id}"`,
							e.offset,
						);
					if (values.length !== axes.length)
						return fail(
							line,
							`The curve "${e.id}" has ${values.length} values but there are ${axes.length} axes`,
							e.offset,
						);
					curves.push(new RadarCurve({ label: e.label ?? e.id, values }));
				}
				continue;
			}
		}
		return fail(line, "Expected axis, curve, title, max, min, ticks, graticule or showLegend");
	}
	if (!curves.length) return fail(header, "A radar needs at least one curve");
	return Result.succeed(
		new Radar({
			...(title ? { title } : {}),
			axes,
			curves,
			min,
			...(max === undefined ? {} : { max }),
			ticks,
			graticule,
			showLegend,
		}),
	);
};
