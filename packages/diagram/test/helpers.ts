import { Effect, Result } from "effect";

import { render, TextMeasure } from "../src/index.ts";
import { scan } from "../src/source.ts";
import type { DiagramType } from "../src/types/types.ts";

/** Parses with one type's parser, throwing on failure so tests read the tree directly. */
export const parseWith = <T>(type: DiagramType<T>, source: string): T => {
	const r = type.parse(scan(source));
	if (Result.isFailure(r)) throw new Error(`${r.failure.message} (line ${r.failure.line})`);
	return r.success;
};

/** The parse error's line, column and message. */
export const errorOf = <T>(type: DiagramType<T>, source: string) => {
	const r = type.parse(scan(source));
	if (Result.isSuccess(r)) throw new Error("Expected a parse error");
	const { line, column, message } = r.failure;
	return { line, column, message };
};

/** Draws with fixed text widths. */
export const draw = (source: string) =>
	Effect.runSync(render(source, "t").pipe(Effect.provide(TextMeasure.fixed)));
