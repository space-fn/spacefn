import { Result, Schema } from "effect";

import { ParseError } from "../../errors.ts";
import { fail, label, type Source } from "../../source.ts";

export class Period extends Schema.Class<Period>("Period")({
	label: Schema.String,
	events: Schema.Array(Schema.String),
}) {}

export class Section extends Schema.Class<Section>("Section")({
	/** Empty for periods listed before any `section`. */
	label: Schema.String,
	periods: Schema.Array(Period),
}) {}

export class Timeline extends Schema.TaggedClass<Timeline>()("Timeline", {
	title: Schema.optionalKey(Schema.String),
	sections: Schema.Array(Section),
}) {}

const IGNORED = /^(accTitle|accDescr)\b/;

/** Splits `a : b : c` at colons, trimming each part. */
const parts = (text: string) => text.split(":").map((p) => p.trim());

/** Parses the documented subset of Mermaid's `timeline` syntax, laid out left to right. */
export const parse = (source: Source): Result.Result<Timeline, ParseError> => {
	const [header, ...body] = source.lines;
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	const h = /^timeline(?:\s+(\S+))?$/.exec(header.text);
	if (!h) return fail(header, "Expected `timeline`");
	if (h[1] && h[1] !== "LR")
		return fail(header, `Only left-to-right timelines are supported, found "${h[1]}"`);

	let title = source.title;
	const sections: Array<{ label: string; periods: Array<{ label: string; events: string[] }> }> =
		[];
	const lastPeriod = () => sections.at(-1)?.periods.at(-1);

	for (const line of body) {
		const text = line.text;
		if (IGNORED.test(text)) continue;
		const t = /^title\s+(.*)$/.exec(text);
		if (t) {
			title = label(t[1]!);
			continue;
		}
		const s = /^section\s+(.*)$/.exec(text);
		if (s) {
			sections.push({ label: label(s[1]!), periods: [] });
			continue;
		}
		if (text.startsWith(":")) {
			const period = lastPeriod();
			if (!period) return fail(line, "An event needs a time period before it");
			period.events.push(...parts(text.slice(1)).filter(Boolean).map(label));
			continue;
		}
		const [period, ...events] = parts(text);
		if (!sections.length) sections.push({ label: "", periods: [] });
		sections.at(-1)!.periods.push({
			label: label(period!),
			events: events.filter(Boolean).map(label),
		});
	}

	return Result.succeed(
		new Timeline({
			...(title !== undefined && { title }),
			sections: sections.map(
				(s) => new Section({ label: s.label, periods: s.periods.map((p) => new Period(p)) }),
			),
		}),
	);
};
