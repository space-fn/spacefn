import { Result, Schema } from "effect";

import { ParseError } from "../../errors.ts";
import { fail, label, type Source } from "../../source.ts";

export const Shape = Schema.Literals([
	"default",
	"square",
	"rounded",
	"circle",
	"bang",
	"cloud",
	"hexagon",
]);
export type Shape = typeof Shape.Type;

export class MindNode extends Schema.Class<MindNode>("MindNode")({
	label: Schema.String,
	shape: Shape,
	depth: Schema.Number,
	/** Index of the parent node; the root has none. */
	parent: Schema.optionalKey(Schema.Number),
}) {}

export class Mindmap extends Schema.TaggedClass<Mindmap>()("Mindmap", {
	title: Schema.optionalKey(Schema.String),
	/** Depth first, the root first. */
	nodes: Schema.Array(MindNode),
}) {}

// Longest opener first so `((` wins over `(`.
const SHAPES: ReadonlyArray<readonly [open: string, close: string, shape: Shape]> = [
	["((", "))", "circle"],
	["))", "((", "bang"],
	["{{", "}}", "hexagon"],
	["(", ")", "rounded"],
	[")", "(", "cloud"],
	["[", "]", "square"],
];

const ID = /^[\p{L}\p{N}_-]*/u;

/** Parses the documented subset of Mermaid's `mindmap` syntax: one root, children by indentation. */
export const parse = (source: Source): Result.Result<Mindmap, ParseError> => {
	const [header, ...body] = source.lines;
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	if (header.text !== "mindmap") return fail(header, "Expected `mindmap`");

	const nodes: MindNode[] = [];
	const stack: Array<{ indent: number; index: number }> = [];
	for (const line of body) {
		const text = line.text.replace(/\s*:::[\w\s-]+$/, "");
		// Icons and classes decorate the node above; they're styling.
		if (/^::icon\(.*\)$/.test(text) || line.text.startsWith(":::")) continue;
		while (stack.length && stack.at(-1)!.indent >= line.indent) stack.pop();
		if (!stack.length && nodes.length)
			return fail(line, "A mindmap has one root; indent this line under it");

		const id = ID.exec(text)![0];
		const rest = text.slice(id.length);
		const bracket = SHAPES.find(([open]) => rest.startsWith(open));
		let shape: Shape = "default";
		let content = text;
		if (bracket) {
			const [open, close] = bracket;
			if (!rest.endsWith(close) || rest.length < open.length + close.length)
				return fail(line, `Expected "${close}" to close "${open}"`, text.length);
			shape = bracket[2];
			content = rest.slice(open.length, rest.length - close.length);
		}
		const parent = stack.at(-1)?.index;
		nodes.push(
			new MindNode({
				label: label(content),
				shape,
				depth: stack.length,
				...(parent !== undefined ? { parent } : {}),
			}),
		);
		stack.push({ indent: line.indent, index: nodes.length - 1 });
	}
	if (!nodes.length) return fail(header, "A mindmap needs a root node");

	return Result.succeed(new Mindmap({ ...(source.title ? { title: source.title } : {}), nodes }));
};
