import { Result, Schema } from "effect";

import { ParseError } from "../../errors.ts";
import { fail, label, type Line, type Source } from "../../source.ts";

export const Shape = Schema.Literals([
	"rect",
	"round",
	"stadium",
	"subroutine",
	"cylinder",
	"circle",
	"diamond",
	"hexagon",
]);
export type Shape = typeof Shape.Type;

export const Kind = Schema.Literals(["node", "space", "group"]);
export type Kind = typeof Kind.Type;

export class Block extends Schema.Class<Block>("Block")({
	kind: Kind,
	id: Schema.optionalKey(Schema.String),
	label: Schema.String,
	shape: Shape,
	/** Columns the block spans in its parent's grid. */
	span: Schema.Number,
	/** Index of the enclosing group; top-level blocks have none. */
	parent: Schema.optionalKey(Schema.Number),
	/** A group's column count; absent means one row of all its children. */
	columns: Schema.optionalKey(Schema.Number),
}) {}

export class BlockEdge extends Schema.Class<BlockEdge>("BlockEdge")({
	from: Schema.String,
	to: Schema.String,
	label: Schema.String,
	arrow: Schema.Boolean,
}) {}

export class BlockDiagram extends Schema.TaggedClass<BlockDiagram>()("BlockDiagram", {
	title: Schema.optionalKey(Schema.String),
	columns: Schema.optionalKey(Schema.Number),
	/** In source order; children follow the group they belong to. */
	blocks: Schema.Array(Block),
	edges: Schema.Array(BlockEdge),
}) {}

// Longest opener first so `((` wins over `(`.
const SHAPES: ReadonlyArray<readonly [open: string, close: string, shape: Shape]> = [
	["([", "])", "stadium"],
	["((", "))", "circle"],
	["[(", ")]", "cylinder"],
	["[[", "]]", "subroutine"],
	["{{", "}}", "hexagon"],
	["(", ")", "round"],
	["[", "]", "rect"],
	["{", "}", "diamond"],
];

const ID = /^[\p{L}\p{N}_][\p{L}\p{N}_-]*/u;
const EDGE = /^(.+?)\s*(?:--\s+"([^"]*)"\s+(-->|---)|(-->|---))\s*(.+)$/;
const IGNORED = /^(classDef|class|style|accTitle|accDescr)\b/;

/** Splits a line into tokens at spaces outside quotes and brackets. */
const tokens = (text: string) => {
	const out: Array<{ text: string; at: number }> = [];
	let depth = 0;
	let quoted = false;
	let start = -1;
	for (let i = 0; i <= text.length; i++) {
		const ch = text[i];
		if (ch === undefined || (!quoted && depth === 0 && /\s/.test(ch))) {
			if (start >= 0) out.push({ text: text.slice(start, i), at: start });
			start = -1;
			continue;
		}
		if (start < 0) start = i;
		if (ch === '"') quoted = !quoted;
		else if (!quoted && "([{".includes(ch)) depth++;
		else if (!quoted && ")]}".includes(ch)) depth = Math.max(0, depth - 1);
	}
	return out;
};

/** Reads a trailing `:n` width. */
const spanOf = (text: string) => {
	const m = /:(\d+)$/.exec(text);
	return m ? { rest: text.slice(0, m.index), span: Number(m[1]) } : { rest: text, span: 1 };
};

/** Parses the documented subset of Mermaid's `block-beta` syntax: a grid of blocks, nested groups and edges. */
export const parse = (source: Source): Result.Result<BlockDiagram, ParseError> => {
	const [header, ...body] = source.lines;
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	if (header.text !== "block-beta" && header.text !== "block")
		return fail(header, "Expected `block-beta`");

	const blocks: Array<{
		kind: Kind;
		id?: string;
		label: string;
		shape: Shape;
		span: number;
		parent?: number;
		columns?: number;
	}> = [];
	const ids = new Map<string, number>();
	const edges: BlockEdge[] = [];
	const pending: Array<{ line: Line; from: string; to: string }> = [];
	const open: number[] = [];
	let columns: number | undefined;

	const add = (line: Line, at: number, text: string): Result.Result<void, ParseError> => {
		const parent = open.at(-1);
		const where = parent === undefined ? {} : { parent };
		const { rest, span } = spanOf(text);
		if (span < 1) return fail(line, "A width must be at least 1", at + rest.length + 1);
		if (rest === "space") {
			blocks.push({ kind: "space", label: "", shape: "rect", span, ...where });
			return Result.succeed(undefined);
		}
		const id = ID.exec(rest)?.[0];
		if (!id) return fail(line, `Expected a block id, found "${rest}"`, at);
		const after = rest.slice(id.length);
		if (after.startsWith("<[")) return fail(line, "Block arrows are not supported", at + id.length);
		let lbl = id;
		let shape: Shape = "rect";
		if (after) {
			const pair = SHAPES.find(([o]) => after.startsWith(o));
			if (!pair) return fail(line, `Unexpected "${after}" after "${id}"`, at + id.length);
			const [o, c, s] = pair;
			if (!after.endsWith(c) || after.length < o.length + c.length)
				return fail(line, `Expected "${c}" to close "${o}"`, at + rest.length);
			lbl = label(after.slice(o.length, -c.length));
			shape = s;
		}
		if (ids.has(id)) return fail(line, `Block "${id}" is already declared`, at);
		ids.set(id, blocks.length);
		blocks.push({ kind: "node", id, label: lbl, shape, span, ...where });
		return Result.succeed(undefined);
	};

	for (const line of body) {
		const text = line.text;
		if (IGNORED.test(text)) continue;
		const cols = /^columns\s+(\S+)$/.exec(text);
		if (cols) {
			const n = cols[1] === "auto" ? undefined : Number(cols[1]);
			if (n !== undefined && !(Number.isInteger(n) && n > 0))
				return fail(line, 'Expected a column count or "auto"', 8);
			const parent = open.at(-1);
			if (parent === undefined) columns = n;
			else if (n === undefined) delete blocks[parent]!.columns;
			else blocks[parent]!.columns = n;
			continue;
		}
		if (text === "end") {
			if (!open.length) return fail(line, "`end` without an open `block`");
			open.pop();
			continue;
		}
		const group = /^block(?::([\p{L}\p{N}_-]+))?(?::(\d+))?$/u.exec(text);
		if (group) {
			const parent = open.at(-1);
			const id = group[1];
			if (id !== undefined) {
				if (ids.has(id)) return fail(line, `Block "${id}" is already declared`, 6);
				ids.set(id, blocks.length);
			}
			open.push(blocks.length);
			blocks.push({
				kind: "group",
				...(id !== undefined ? { id } : {}),
				label: "",
				shape: "rect",
				span: group[2] ? Number(group[2]) : 1,
				...(parent === undefined ? {} : { parent }),
			});
			continue;
		}
		const edge = EDGE.exec(text);
		if (edge) {
			const [, left, text2, kind1, kind2, right] = edge;
			const from = left!.trim();
			const to = right!.trim();
			for (const id of [from, to])
				if (ID.exec(id)?.[0] !== id)
					return fail(line, `Expected a block id, found "${id}"`, text.indexOf(id));
			edges.push(
				new BlockEdge({
					from,
					to,
					label: text2 ? label(text2) : "",
					arrow: (kind1 ?? kind2) === "-->",
				}),
			);
			pending.push({ line, from, to });
			continue;
		}
		for (const t of tokens(text)) {
			const r = add(line, t.at, t.text);
			if (Result.isFailure(r)) return Result.fail(r.failure);
		}
	}
	for (const { line, from, to } of pending)
		for (const id of [from, to])
			if (!ids.has(id)) return fail(line, `No block with id "${id}"`, line.text.indexOf(id));
	if (open.length) {
		const last = body.at(-1)!;
		return fail(last, "Expected `end` to close the open `block`", last.text.length);
	}

	return Result.succeed(
		new BlockDiagram({
			...(source.title !== undefined ? { title: source.title } : {}),
			...(columns !== undefined ? { columns } : {}),
			blocks: blocks.map((b) => new Block(b)),
			edges,
		}),
	);
};
