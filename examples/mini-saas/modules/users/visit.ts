import { Effect, Schema } from "effect";
import { Command } from "effect/ui";

/** Loads `to` afresh, so the server renders it for whoever is signed in now. */
export const Visit = Command.make("Visit", { args: { to: Schema.String } }, ({ to }) =>
	Effect.sync(() => window.location.assign(to)).pipe(Effect.andThen(Effect.never)),
);

/**
 * The `?to=` a sign-in page was sent with, if it's a path on this site; else home. Visible
 * ASCII only, and no `/` or `\` after the first slash: a browser reads `/\evil.test` as
 * `//evil.test`, and drops a tab, so `/\t/evil.test` is `//evil.test` too.
 */
export const backTo = (to: string | undefined): string =>
	to !== undefined && /^\/(?![/\\])[\x21-\x7e]*$/.test(to) ? to : "/";

/** `path` with `?to=` set, when there's somewhere to go back to. */
export const withTo = (path: string, to: string | undefined): string =>
	backTo(to) === "/" ? path : `${path}?to=${encodeURIComponent(backTo(to))}`;
