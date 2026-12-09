import { Result, Schema } from "effect";

import { ParseError } from "../../errors.ts";
import { fail, label, type Source } from "../../source.ts";
import { IGNORED, toNumber } from "../chart.ts";

export class TreemapItem extends Schema.Class<TreemapItem>("TreemapItem")({
	label: Schema.String,
	/** A leaf's value; a section has none and sums its children. */
	value: Schema.optionalKey(Schema.Number),
	/** Index of the parent section, or -1 at the top. */
	parent: Schema.Number,
}) {}

export class Treemap extends Schema.TaggedClass<Treemap>()("Treemap", {
	title: Schema.optionalKey(Schema.String),
	/** Items in source order; a parent always comes before its children. */
	items: Schema.Array(TreemapItem),
}) {}

const ITEM = /^("[^"]*")\s*(?::(?!::)\s*([^:\s]+))?\s*(?::::[\w-]+)?$/;

/** Parses Mermaid's `treemap-beta`: indented `"Section"` and `"Leaf": value` lines. */
export const parse = (source: Source): Result.Result<Treemap, ParseError> => {
	const [header, ...body] = source.lines;
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	if (!/^treemap(-beta)?$/.test(header.text)) return fail(header, "Expected `treemap-beta`");
	let title = source.title;
	const items: TreemapItem[] = [];
	// Open sections, outermost first, with their indents.
	const stack: Array<{ index: number; indent: number }> = [];
	for (const line of body) {
		if (IGNORED.test(line.text) || /^classDef\s/.test(line.text)) continue;
		const t = /^title\s+(.*)$/.exec(line.text);
		if (t) {
			title = label(t[1]!);
			continue;
		}
		const m = ITEM.exec(line.text);
		if (!m) return fail(line, 'Expected an item such as "Section" or "Leaf": 10');
		while (stack.length && stack.at(-1)!.indent >= line.indent) stack.pop();
		const parent = stack.at(-1)?.index ?? -1;
		if (parent >= 0 && items[parent]!.value !== undefined)
			return fail(line, `"${items[parent]!.label}" has a value, so it cannot hold other items`);
		let value: number | undefined;
		if (m[2] !== undefined) {
			value = toNumber(m[2]);
			if (value === undefined || value < 0)
				return fail(
					line,
					`Expected a number of zero or more, found "${m[2]}"`,
					line.text.indexOf(m[2], m[1]!.length),
				);
		}
		const index =
			items.push(
				new TreemapItem({ label: label(m[1]!), ...(value === undefined ? {} : { value }), parent }),
			) - 1;
		stack.push({ index, indent: line.indent });
	}
	if (!items.some((i) => i.value !== undefined))
		return fail(header, "A treemap needs at least one item with a value");
	return Result.succeed(new Treemap({ ...(title ? { title } : {}), items }));
};
