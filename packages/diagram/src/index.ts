import { Effect, Result } from "effect";

import { type DiagramError, ParseError, UnknownDiagram } from "./errors.ts";
import type { TextMeasure } from "./measure.ts";
import { scan } from "./source.ts";
import type { EdgeStyle } from "./svg.ts";
import { types } from "./types/index.ts";
import type { DiagramType } from "./types/types.ts";

export { type DiagramError, ParseError, UnknownDiagram } from "./errors.ts";
export { FontSize, TextMeasure } from "./measure.ts";

/** Reads a diagram's source and picks its type from the first word of its header line. */
const read = (
	source: string,
): Result.Result<
	{ type: DiagramType<unknown>; tree: unknown; edgeStyle: EdgeStyle },
	DiagramError
> => {
	const src = scan(source);
	const header = src.lines[0];
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	const keyword = /^[\w-]+/.exec(header.text)?.[0] ?? header.text;
	const type = types.find((t) => t.keywords.includes(keyword));
	if (!type) return Result.fail(new UnknownDiagram({ keyword, line: header.number }));
	return Result.map(type.parse(src), (tree) => ({ type, tree, edgeStyle: src.edgeStyle }));
};

/** Parses a diagram's source into its tree, or the first error with its line. */
export const parse = (source: string): Result.Result<unknown, DiagramError> =>
	Result.map(read(source), ({ tree }) => tree);

let drawn = 0;

/** Parses and draws a diagram as an SVG string, coloured only by diagram.css classes. */
export const render = Effect.fn("render")(function* (source: string, id?: string) {
	const { type, tree, edgeStyle } = yield* Effect.fromResult(read(source));
	return yield* type.draw(tree, { id: id ?? `diagram-${++drawn}`, edgeStyle });
}) as (source: string, id?: string) => Effect.Effect<string, DiagramError, TextMeasure>;
