import { Schema } from "effect";

/** The source breaks the documented syntax at a line (1-based) and column (1-based). */
export class ParseError extends Schema.TaggedError<ParseError>()("ParseError", {
	message: Schema.String,
	line: Schema.Number,
	column: Schema.Number,
}) {}

/** The first line names no diagram type spacefn-diagram draws. */
export class UnknownDiagram extends Schema.TaggedError<UnknownDiagram>()("UnknownDiagram", {
	keyword: Schema.String,
	line: Schema.Number,
}) {
	override get message() {
		return `Unknown diagram type "${this.keyword}"`;
	}
}

export type DiagramError = ParseError | UnknownDiagram;
