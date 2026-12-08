/**
 * How spacefn options take a length of time (ADR 0031): a readable string such
 * as `"30 days"`, or an Effect `Duration`. Never a bare number, whose unit
 * nobody can see, nor `"Infinity"`: to make something last forever, leave the
 * option out.
 */
import { Duration } from "effect";

export type DurationInput = `${number} ${Duration.Unit}` | Duration.Duration;

/** Whole seconds, for the APIs that take them. */
export const toSeconds = (input: DurationInput): number =>
	Math.round(Duration.toSeconds(Duration.fromInputUnsafe(input)));
