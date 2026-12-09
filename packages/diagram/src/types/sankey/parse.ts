import { Result, Schema } from "effect";

import { ParseError } from "../../errors.ts";
import { fail, label, type Source } from "../../source.ts";
import { toNumber } from "../chart.ts";

export class SankeyLink extends Schema.Class<SankeyLink>("SankeyLink")({
	/** Index into `nodes`. */
	source: Schema.Number,
	target: Schema.Number,
	value: Schema.Number,
}) {}

export class Sankey extends Schema.TaggedClass<Sankey>()("Sankey", {
	title: Schema.optionalKey(Schema.String),
	/** Node names, in order of first mention. */
	nodes: Schema.Array(Schema.String),
	links: Schema.Array(SankeyLink),
}) {}

/** Splits one CSV row into fields with their offsets; `""` inside quotes is a quote. */
const fields = (text: string) => {
	const out: Array<{ text: string; offset: number }> = [];
	let i = 0;
	while (i <= text.length) {
		while (text[i] === " ") i++;
		const offset = i;
		let value = "";
		if (text[i] === '"') {
			i++;
			while (i < text.length && !(text[i] === '"' && text[i + 1] !== '"')) {
				value += text[i];
				i += text[i] === '"' ? 2 : 1;
			}
			i++;
			while (i < text.length && text[i] !== ",") i++;
		} else {
			while (i < text.length && text[i] !== ",") value += text[i++];
			value = value.trim();
		}
		out.push({ text: value, offset });
		i++;
	}
	return out;
};

/** Parses Mermaid's `sankey-beta`: CSV rows of `source,target,value`. */
export const parse = (source: Source): Result.Result<Sankey, ParseError> => {
	const [header, ...body] = source.lines;
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	if (!/^sankey(-beta)?$/.test(header.text)) return fail(header, "Expected `sankey-beta`");
	const nodes: string[] = [];
	const index = new Map<string, number>();
	const out: number[][] = [];
	const links: SankeyLink[] = [];
	const node = (name: string) => {
		let i = index.get(name);
		if (i === undefined) {
			i = nodes.push(name) - 1;
			index.set(name, i);
			out.push([]);
		}
		return i;
	};
	const reaches = (from: number, to: number): boolean => {
		const seen = new Set<number>();
		const stack = [from];
		while (stack.length) {
			const n = stack.pop()!;
			if (n === to) return true;
			if (seen.has(n)) continue;
			seen.add(n);
			stack.push(...out[n]!);
		}
		return false;
	};
	for (const line of body) {
		const row = fields(line.text);
		if (row.length !== 3 || !row[0]!.text || !row[1]!.text)
			return fail(line, "Expected a row such as Source,Target,42");
		const value = toNumber(row[2]!.text);
		if (value === undefined || value <= 0)
			return fail(line, `Expected a number above zero, found "${row[2]!.text}"`, row[2]!.offset);
		const s = node(label(row[0]!.text));
		const t = node(label(row[1]!.text));
		if (s === t || reaches(t, s)) return fail(line, `This row closes a loop back to "${nodes[s]}"`);
		out[s]!.push(t);
		links.push(new SankeyLink({ source: s, target: t, value }));
	}
	if (!links.length) return fail(header, "A sankey needs at least one row");
	const title = source.title;
	return Result.succeed(new Sankey({ ...(title ? { title } : {}), nodes, links }));
};
