import { Effect, Option, Schema } from "effect";
import { Kv } from "spacefn";

import { Jobs } from "#infra/queue.ts";

/** What the `jobs` queue carries: where the job was sent from. */
export const Job = Schema.Struct({ at: Schema.String });

/** What the last job left in KV, or `none`. */
export const overview = Effect.map(Kv.get("job"), (job) => ({
	job: Option.getOrElse(job, () => "none"),
}));

export const sendJob = (at: string) => Jobs.send({ at });

/** The queue consumer: records that the job ran. */
export const runJob = ({ at }: typeof Job.Type) => Kv.set("job", `done in ${at}`);

/** Which runtime serves the app: `bun`, or `node` under Vite in dev. */
export const runtime = Effect.sync(() => ("Bun" in globalThis ? "bun" : "node"));

export const nightly = Effect.log("nightly run");
