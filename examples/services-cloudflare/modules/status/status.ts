import { Effect, Option, Redacted, Schema } from "effect";
import { Kv } from "spacefn";

import { ApiKey, Greeting } from "#infra/env.ts";
import { Jobs } from "#infra/queue.ts";
import MainDb from "#space/db/main.ts";

/** What the `jobs` queue carries: where the job was sent from. */
export const Job = Schema.Struct({ at: Schema.String });

/** A note added on each visit, then what every binding holds. */
export const overview = Effect.gen(function* () {
	yield* MainDb.addNote({ text: "hi" });
	return {
		greeting: yield* Greeting,
		notes: Option.getOrThrow(yield* MainDb.countNotes()).n,
		job: Option.getOrElse(yield* Kv.get("job"), () => "none"),
		secretLength: Redacted.value(yield* ApiKey).length,
	};
});

export const sendJob = (at: string) => Jobs.send({ at });

/** The queue consumer: records that the job ran. */
export const runJob = ({ at }: typeof Job.Type) => Kv.set("job", `done in ${at}`);

export const nightly = Effect.log("nightly run");
