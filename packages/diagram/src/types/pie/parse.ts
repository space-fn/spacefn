import { Result, Schema } from "effect";

import { ParseError } from "../../errors.ts";
import { fail, label, type Source } from "../../source.ts";
import { IGNORED, toNumber } from "../chart.ts";

export class PieSlice extends Schema.Class<PieSlice>("PieSlice")({
	label: Schema.String,
	value: Schema.Number,
}) {}

export class Pie extends Schema.TaggedClass<Pie>()("Pie", {
	title: Schema.optionalKey(Schema.String),
	/** `showData`: the legend shows each slice's value. */
	showData: Schema.Boolean,
	slices: Schema.Array(PieSlice),
}) {}

const SLICE = /^("[^"]*"|'[^']*')\s*:\s*(.*)$/;

/** Parses Mermaid's `pie`: a title and `"label" : value` slices. */
export const parse = (source: Source): Result.Result<Pie, ParseError> => {
	const [header, ...body] = source.lines;
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	const head = /^pie(\s+showData)?(?:\s+title\s+(.*))?$/.exec(header.text);
	if (!head) return fail(header, "Expected `pie`, optionally followed by showData and a title");
	let title = head[2] ? label(head[2]) : source.title;
	const slices: PieSlice[] = [];
	for (const line of body) {
		if (IGNORED.test(line.text)) continue;
		const t = /^title\s+(.*)$/.exec(line.text);
		if (t) {
			title = label(t[1]!);
			continue;
		}
		const s = SLICE.exec(line.text);
		if (!s) return fail(line, 'Expected a slice such as "Label" : 42');
		const value = toNumber(s[2]!);
		if (value === undefined || value < 0)
			return fail(
				line,
				`Expected a number of zero or more, found "${s[2]}"`,
				line.text.length - s[2]!.length,
			);
		slices.push(new PieSlice({ label: label(s[1]!.replace(/^'(.*)'$/, "$1")), value }));
	}
	if (!slices.length) return fail(header, "A pie needs at least one slice");
	return Result.succeed(
		new Pie({ ...(title ? { title } : {}), showData: head[1] !== undefined, slices }),
	);
};
