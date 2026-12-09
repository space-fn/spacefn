import { Result, Schema } from "effect";

import { ParseError } from "../../errors.ts";
import { fail, label, type Line, type Source } from "../../source.ts";

export const Direction = Schema.Literals(["TB", "BT", "LR", "RL"]);
export type Direction = typeof Direction.Type;

export const Shape = Schema.Literals([
	"rect",
	"round",
	"stadium",
	"subroutine",
	"cylinder",
	"circle",
	"double-circle",
	"flag",
	"diamond",
	"hexagon",
	"parallelogram",
	"parallelogram-alt",
	"trapezoid",
	"trapezoid-alt",
]);
export type Shape = typeof Shape.Type;

export const Stroke = Schema.Literals(["solid", "dotted", "thick", "invisible"]);
export type Stroke = typeof Stroke.Type;

export const Head = Schema.Literals(["none", "arrow", "circle", "cross"]);
export type Head = typeof Head.Type;

export class FlowNode extends Schema.Class<FlowNode>("FlowNode")({
	id: Schema.String,
	label: Schema.String,
	shape: Shape,
	/** The subgraph the node was first declared in. */
	parent: Schema.optionalKey(Schema.String),
}) {}

export class FlowEdge extends Schema.Class<FlowEdge>("FlowEdge")({
	from: Schema.String,
	to: Schema.String,
	label: Schema.String,
	stroke: Stroke,
	start: Head,
	end: Head,
	/** Extra dashes or dots lengthen an edge by that many ranks. */
	length: Schema.Number,
}) {}

export class Subgraph extends Schema.Class<Subgraph>("Subgraph")({
	id: Schema.String,
	label: Schema.String,
	parent: Schema.optionalKey(Schema.String),
	direction: Schema.optionalKey(Direction),
}) {}

export class Flowchart extends Schema.TaggedClass<Flowchart>()("Flowchart", {
	title: Schema.optionalKey(Schema.String),
	direction: Direction,
	nodes: Schema.Array(FlowNode),
	edges: Schema.Array(FlowEdge),
	subgraphs: Schema.Array(Subgraph),
}) {}

// Shape brackets, longest opener first so `((` wins over `(`.
const SHAPES: ReadonlyArray<readonly [open: string, close: string, shape: Shape]> = [
	["(((", ")))", "double-circle"],
	["([", "])", "stadium"],
	["((", "))", "circle"],
	["[(", ")]", "cylinder"],
	["[[", "]]", "subroutine"],
	["{{", "}}", "hexagon"],
	["[/", "/]", "parallelogram"],
	["[/", "\\]", "trapezoid"],
	["[\\", "\\]", "parallelogram-alt"],
	["[\\", "/]", "trapezoid-alt"],
	["(", ")", "round"],
	["[", "]", "rect"],
	["{", "}", "diamond"],
	[">", "]", "flag"],
];

const ID = /^[\p{L}\p{N}_][\p{L}\p{N}_-]*/u;

// An edge: optional start head, a body of dashes, equals, dots or tildes, an optional end head.
const EDGE = /^(<|x|o)?(-{2,}|={2,}|-?\.+-|~{3,})(>|x|o)?(?=[\s\p{L}\p{N}_"|([{>]|$)/u;
// An edge with text in its middle: `-- text -->`, `== text ==>`, `-. text .->`.
const TEXT_EDGE =
	/^(<)?(--|==|-\.)\s+(.+?)\s+(-{2,}|={2,}|\.+-)(>|x|o)?(?=[\s\p{L}\p{N}_"([{>]|$)/u;

interface Draft {
	label: string | undefined;
	shape: Shape;
	parent: string | undefined;
	order: number;
}

/** A cursor over one statement, tracking its column for errors. */
class Cursor {
	pos = 0;
	readonly line: Line;
	readonly text: string;
	readonly offset: number;
	constructor(line: Line, text: string, offset: number) {
		this.line = line;
		this.text = text;
		this.offset = offset;
	}
	get rest() {
		return this.text.slice(this.pos);
	}
	get done() {
		return this.pos >= this.text.length;
	}
	skipSpace() {
		while (this.pos < this.text.length && /\s/.test(this.text[this.pos]!)) this.pos++;
	}
	fail(message: string) {
		return fail(this.line, message, this.offset + this.pos);
	}
}

const headOf = (ch: string | undefined): Head =>
	ch === ">" || ch === "<" ? "arrow" : ch === "o" ? "circle" : ch === "x" ? "cross" : "none";

const strokeOf = (body: string): Stroke =>
	body.startsWith("~")
		? "invisible"
		: body.startsWith("=")
			? "thick"
			: body.includes(".")
				? "dotted"
				: "solid";

/** Extra length: `--->` and `-..->` are one rank longer than `-->` and `-.->`. */
const lengthOf = (body: string, stroke: Stroke) =>
	stroke === "dotted"
		? Math.max(0, body.replace(/-/g, "").length - 1)
		: Math.max(0, body.length - 2);

/** Splits a line into statements at `;` outside quotes and brackets. */
const statements = (text: string) => {
	const parts: Array<{ text: string; offset: number }> = [];
	let depth = 0;
	let quoted = false;
	let start = 0;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i]!;
		if (ch === '"') quoted = !quoted;
		else if (!quoted && "([{".includes(ch)) depth++;
		else if (!quoted && ")]}".includes(ch)) depth = Math.max(0, depth - 1);
		else if (!quoted && depth === 0 && ch === ";") {
			parts.push({ text: text.slice(start, i), offset: start });
			start = i + 1;
		}
	}
	parts.push({ text: text.slice(start), offset: start });
	return parts
		.map((p) => ({
			text: p.text.trimEnd(),
			offset: p.offset + (p.text.length - p.text.trimStart().length),
		}))
		.map((p) => ({ ...p, text: p.text.trimStart() }))
		.filter((p) => p.text !== "");
};

const IGNORED = /^(classDef|class|style|linkStyle|click|accTitle|accDescr)\b/;

/** Parses the documented subset of Mermaid's `flowchart` / `graph` syntax. */
export const parse = (source: Source): Result.Result<Flowchart, ParseError> => {
	const [header, ...body] = source.lines;
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	const head = /^(flowchart|graph)(?:\s+(TB|TD|BT|LR|RL))?\s*;?$/.exec(header.text);
	if (!head) return fail(header, "Expected `flowchart` followed by TB, TD, BT, LR or RL");
	const direction: Direction = head[2] === "TD" || !head[2] ? "TB" : (head[2] as Direction);

	const nodes = new Map<string, Draft>();
	const edges: FlowEdge[] = [];
	const subgraphs: Subgraph[] = [];
	const stack: Array<{ id: string; line: Line; draft: { label: string; direction?: Direction } }> =
		[];
	const subgraphDrafts = new Map<
		string,
		{ label: string; parent: string | undefined; direction?: Direction }
	>();
	let anonymous = 0;

	const declare = (id: string, text: string | undefined, shape: Shape | undefined) => {
		const parent = stack.at(-1)?.id;
		const draft = nodes.get(id);
		if (!draft) {
			nodes.set(id, { label: text, shape: shape ?? "rect", parent, order: nodes.size });
		} else {
			if (text !== undefined) draft.label = text;
			if (shape) draft.shape = shape;
			// A node mentioned first outside a subgraph moves into the subgraph that lists it.
			if (parent && draft.parent === undefined) draft.parent = parent;
		}
	};

	/** Reads one node reference (`id`, `id[text]`, `id:::class`), declaring it. */
	const node = (cur: Cursor): Result.Result<string, ParseError> => {
		cur.skipSpace();
		const m = ID.exec(cur.rest);
		if (!m) return cur.fail("Expected a node id");
		// `-` may start an edge: `A---B` is A, an edge, then B.
		let id = m[0];
		const dash = /--|-\.|-$/.exec(id);
		if (dash) id = id.slice(0, dash.index);
		if (id === "") return cur.fail("Expected a node id");
		if (id === "end" || id === "subgraph")
			return cur.fail(`"${id}" is a keyword and can't be a node id`);
		cur.pos += id.length;
		let text: string | undefined;
		let shape: Shape | undefined;
		const rest = cur.rest;
		const bracket = SHAPES.find(([open]) => rest.startsWith(open));
		if (bracket) {
			const open = bracket[0];
			const inner = rest.slice(open.length);
			let content: string;
			let after: string;
			if (inner.startsWith('"')) {
				const close = inner.indexOf('"', 1);
				if (close < 0) return cur.fail("Unclosed quote in node text");
				content = inner.slice(0, close + 1);
				after = inner.slice(close + 1);
			} else {
				// The earliest closer of any shape sharing this opener.
				const candidates = SHAPES.filter(([o]) => o === open)
					.map(([, c]) => ({ c, at: inner.indexOf(c) }))
					.filter((x) => x.at >= 0)
					.sort((a, b) => a.at - b.at);
				if (!candidates.length) return cur.fail(`Unclosed "${open}" in node ${id}`);
				content = inner.slice(0, candidates[0]!.at);
				after = inner.slice(candidates[0]!.at);
			}
			const match = SHAPES.find(([o, c]) => o === open && after.startsWith(c));
			if (!match) return cur.fail(`Unclosed "${open}" in node ${id}`);
			text = label(content);
			shape = match[2];
			cur.pos += open.length + content.length + match[1].length;
		} else if (rest.startsWith("@{")) {
			return cur.fail(
				"The `@{ shape: … }` node syntax isn't supported; use brackets such as A[text] or A{text}",
			);
		}
		const cls = /^:::[\w-]+/.exec(cur.rest);
		if (cls) cur.pos += cls[0].length;
		declare(id, text, shape);
		return Result.succeed(id);
	};

	/** Reads `A & B & C`. */
	const group = (cur: Cursor): Result.Result<string[], ParseError> => {
		const ids: string[] = [];
		for (;;) {
			const r = node(cur);
			if (Result.isFailure(r)) return Result.fail(r.failure);
			ids.push(r.success);
			cur.skipSpace();
			if (!cur.rest.startsWith("&")) return Result.succeed(ids);
			cur.pos++;
		}
	};

	const edge = (cur: Cursor) => {
		cur.skipSpace();
		const text = TEXT_EDGE.exec(cur.rest);
		if (text) {
			cur.pos += text[0].length;
			const stroke = strokeOf(text[4]!);
			return {
				label: label(text[3]!),
				stroke,
				start: headOf(text[1]),
				end: headOf(text[5]),
				length: lengthOf(text[4]!.replace(/>$/, ""), stroke),
			};
		}
		const m = EDGE.exec(cur.rest);
		if (!m) return undefined;
		cur.pos += m[0].length;
		const stroke = strokeOf(m[2]!);
		let edgeLabel = "";
		cur.skipSpace();
		const pipe = /^\|([^|]*)\|/.exec(cur.rest);
		if (pipe) {
			edgeLabel = label(pipe[1]!);
			cur.pos += pipe[0].length;
		}
		return {
			label: edgeLabel,
			stroke,
			start: headOf(m[1]),
			end: headOf(m[3]),
			length: lengthOf(m[2]!, stroke),
		};
	};

	const chain = (cur: Cursor): Result.Result<void, ParseError> => {
		let left = group(cur);
		if (Result.isFailure(left)) return Result.fail(left.failure);
		for (;;) {
			cur.skipSpace();
			if (cur.done) return Result.succeed(undefined);
			const e = edge(cur);
			if (!e)
				return cur.fail(`Expected an edge such as --> or ---, found "${cur.rest.slice(0, 12)}"`);
			const right = group(cur);
			if (Result.isFailure(right)) return Result.fail(right.failure);
			for (const from of left.success)
				for (const to of right.success) edges.push(new FlowEdge({ from, to, ...e }));
			left = right;
		}
	};

	for (const line of body) {
		for (const stmt of statements(line.text)) {
			const text = stmt.text;
			if (IGNORED.test(text)) continue;
			const sub = /^subgraph(?:\s+(.*))?$/.exec(text);
			if (sub) {
				const spec = (sub[1] ?? "").trim();
				let id: string;
				let title: string;
				const bracketed = /^([\p{L}\p{N}_-]+)\s*\[(.*)\]$/u.exec(spec);
				if (bracketed) [id, title] = [bracketed[1]!, label(bracketed[2]!)];
				else if (spec.startsWith('"')) [id, title] = [`subgraph-${++anonymous}`, label(spec)];
				else if (/^[\p{L}\p{N}_-]+$/u.test(spec)) [id, title] = [spec, spec];
				else if (spec === "") [id, title] = [`subgraph-${++anonymous}`, ""];
				else [id, title] = [`subgraph-${++anonymous}`, label(spec)];
				if (subgraphDrafts.has(id) || nodes.has(id))
					return fail(line, `"${id}" is already declared`, stmt.offset);
				const draft = { label: title, parent: stack.at(-1)?.id };
				subgraphDrafts.set(id, draft);
				stack.push({ id, line, draft });
				continue;
			}
			if (text === "end") {
				const top = stack.pop();
				if (!top) return fail(line, "`end` without a matching `subgraph`", stmt.offset);
				const d = subgraphDrafts.get(top.id)!;
				subgraphs.push(
					new Subgraph({
						id: top.id,
						label: d.label,
						...(d.parent ? { parent: d.parent } : {}),
						...(d.direction ? { direction: d.direction } : {}),
					}),
				);
				continue;
			}
			const dir = /^direction\s+(TB|TD|BT|LR|RL)$/.exec(text);
			if (dir) {
				const top = stack.at(-1);
				if (top)
					subgraphDrafts.get(top.id)!.direction = dir[1] === "TD" ? "TB" : (dir[1] as Direction);
				continue;
			}
			const r = chain(new Cursor(line, text, stmt.offset));
			if (Result.isFailure(r)) return Result.fail(r.failure);
		}
	}
	const open = stack.at(-1);
	if (open) return fail(open.line, `subgraph "${open.id}" has no \`end\``);

	// An edge to a subgraph id targets the subgraph, not a new node.
	for (const id of subgraphDrafts.keys()) nodes.delete(id);

	return Result.succeed(
		new Flowchart({
			...(source.title ? { title: source.title } : {}),
			direction,
			nodes: [...nodes].map(
				([id, d]) =>
					new FlowNode({
						id,
						label: d.label ?? id,
						shape: d.shape,
						...(d.parent ? { parent: d.parent } : {}),
					}),
			),
			edges,
			subgraphs,
		}),
	);
};
