import { Effect, Option, Schema } from "effect";
import { Job, Kv } from "spacefn";

import { Jobs } from "#config/queue.ts";

/** Where the last job was sent from. */
const LastJob = Kv.make("job", { value: Schema.String });

/** Records where it was sent from, on the `jobs` queue. */
export class RecordJob extends Job.Class<RecordJob>("RecordJob")(
	{ at: Schema.String },
	{ queue: Jobs },
	({ at }) => LastJob.set(`done in ${at}`),
) {}

/** What the last job left in KV, or `none`. */
export const overview = Effect.map(LastJob.get(), (job) => ({
	job: Option.getOrElse(job, () => "none"),
}));

export const sendJob = (at: string) => RecordJob.dispatch({ at });

/** Which runtime serves the app: `bun`, or `node` under Vite in dev. */
export const runtime = Effect.sync(() => ("Bun" in globalThis ? "bun" : "node"));

export const nightly = Effect.log("nightly run");
