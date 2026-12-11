import { Effect, Option, Redacted, Schema } from "effect";
import { Job, Kv } from "spacefn";

import { ApiKey, Greeting } from "#infra/env.ts";
import { Jobs } from "#infra/queue.ts";
import MainDb from "#space/db/main.ts";

/** Where the last job was sent from. */
const LastJob = Kv.make("job", { value: Schema.String });

/** Records where it was sent from, on the `jobs` queue. */
export class RecordJob extends Job.Class<RecordJob>("RecordJob")(
	{ at: Schema.String },
	{ queue: Jobs },
	({ at }) => LastJob.set(`done in ${at}`),
) {}

/** A note added on each visit, then what every binding holds. */
export const overview = Effect.gen(function* () {
	yield* MainDb.addNote({ text: "hi" });
	return {
		greeting: yield* Greeting,
		notes: Option.getOrThrow(yield* MainDb.countNotes()).n,
		job: Option.getOrElse(yield* LastJob.get(), () => "none"),
		secretLength: Redacted.value(yield* ApiKey).length,
	};
});

export const sendJob = (at: string) => RecordJob.dispatch({ at });

export const nightly = Effect.log("nightly run");
