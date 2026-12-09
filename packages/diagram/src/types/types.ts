import type { Effect, Result } from "effect";

import type { ParseError } from "../errors.ts";
import type { TextMeasure } from "../measure.ts";
import type { Source } from "../source.ts";
import type { EdgeStyle } from "../svg.ts";

/** What a diagram's drawing needs besides its tree. */
export interface DrawContext {
	/** Unique per drawn diagram, prefixes ids (markers, clip paths) so diagrams on one page don't clash. */
	readonly id: string;
	/** How graph edges are drawn, from the front matter's `config.flowchart.curve`. */
	readonly edgeStyle: EdgeStyle;
}

/** One diagram type: the header keywords that select it, its parser and its drawing. */
export interface DiagramType<T> {
	readonly keywords: ReadonlyArray<string>;
	readonly parse: (source: Source) => Result.Result<T, ParseError>;
	readonly draw: (tree: T, context: DrawContext) => Effect.Effect<string, never, TextMeasure>;
}

/** Declares a diagram type, keeping its tree type tied to its parser and drawing. */
export const diagramType = <T>(type: DiagramType<T>): DiagramType<T> => type;
