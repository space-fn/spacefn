import { Result, Schema } from "effect";

import { ParseError } from "../../errors.ts";
import { fail, label, type Source } from "../../source.ts";
import { IGNORED } from "../chart.ts";

export class PacketBlock extends Schema.Class<PacketBlock>("PacketBlock")({
	/** First and last bit, inclusive. */
	start: Schema.Number,
	end: Schema.Number,
	label: Schema.String,
}) {}

export class Packet extends Schema.TaggedClass<Packet>()("Packet", {
	title: Schema.optionalKey(Schema.String),
	blocks: Schema.Array(PacketBlock),
}) {}

const BLOCK = /^(?:(\d+)(?:\s*-\s*(\d+))?|\+(\d+))\s*:\s*("[^"]*")$/;

/** Parses Mermaid's `packet-beta`: `0-15: "Label"`, `16: "Label"` and `+8: "Label"` blocks, in bit order. */
export const parse = (source: Source): Result.Result<Packet, ParseError> => {
	const [header, ...body] = source.lines;
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	if (!/^packet(-beta)?$/.test(header.text)) return fail(header, "Expected `packet-beta`");
	let title = source.title;
	const blocks: PacketBlock[] = [];
	for (const line of body) {
		if (IGNORED.test(line.text)) continue;
		const t = /^title\s+(.*)$/.exec(line.text);
		if (t) {
			title = label(t[1]!);
			continue;
		}
		const m = BLOCK.exec(line.text);
		if (!m) return fail(line, 'Expected a block such as 0-15: "Source port" or +8: "Flags"');
		const next = blocks.length ? blocks.at(-1)!.end + 1 : 0;
		const start = m[3] ? next : Number(m[1]);
		const end = m[3] ? next + Number(m[3]) - 1 : m[2] ? Number(m[2]) : start;
		if (start !== next) return fail(line, `Expected this block to start at bit ${next}`);
		if (end < start)
			return fail(line, `Expected a block of one bit or more`, line.text.indexOf(m[3] ?? m[2]!));
		blocks.push(new PacketBlock({ start, end, label: label(m[4]!) }));
	}
	if (!blocks.length) return fail(header, "A packet needs at least one block");
	return Result.succeed(new Packet({ ...(title ? { title } : {}), blocks }));
};
