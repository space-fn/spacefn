import { Effect, Schema } from "effect";
import { Command } from "effect/ui";

/** Loads `to` afresh, so the server renders it for whoever is signed in now. */
export const Visit = Command.make("Visit", { args: { to: Schema.String } }, ({ to }) =>
	Effect.sync(() => window.location.assign(to)).pipe(Effect.andThen(Effect.never)),
);
