import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Queue } from "spacefn";
import { FailedJobs } from "spacefn/internal/runtime";

import { failedJobsLayer } from "../../src/node/failed-jobs.ts";
import { queueLayer } from "../../src/node/queue.ts";
import { SpaceState } from "../../src/node/state.ts";
import { build, stateAt } from "./helpers.ts";

const envelope = (to: string) => ({ job: "Send", payload: { to }, tries: 3, backoff: [] });
const failed = { at: 86_400_000, attempts: 3, why: "failed", error: "smtp down\n  at send" };

describe("failed Jobs", () => {
	it.live("lists the given-up Jobs and sends them back to their queue", () =>
		Effect.gen(function* () {
			const state = stateAt("failed-jobs.db");
			const q = yield* build(Queue, queueLayer.pipe(Layer.provide(state)));
			const jobs = yield* build(FailedJobs, failedJobsLayer.pipe(Layer.provide(state)));
			const sql = yield* build(SpaceState, state);
			yield* q.send("emails", envelope("waiting"));
			yield* q.send("emails-failed", { ...envelope("ada"), failed });
			yield* q.send("sms-failed", { ...envelope("bob"), failed });
			yield* q.send("sms-failed", "not a Job");

			const all = yield* jobs.list();
			expect(all.map(({ queue, job, why }) => [queue, job, why])).toEqual([
				["emails", "Send", "failed"],
				["sms", "Send", "failed"],
				["sms", "(not a Job)", undefined],
			]);
			expect(all[0]).toMatchObject({ at: 86_400_000, attempts: 3, error: "smtp down\n  at send" });
			expect(yield* jobs.list("emails")).toHaveLength(1);

			// An id of a Job that is still waiting isn't a failed one.
			const [waiting] = yield* sql<{ id: string }>`
				SELECT id FROM space_queue WHERE queue = 'emails'`;
			expect(yield* jobs.retry({ id: waiting!.id })).toBe(0);
			expect(yield* jobs.retry({ id: all[0]!.id })).toBe(1);
			const back = yield* sql<{ body: string; attempts: number }>`
				SELECT body, attempts FROM space_queue WHERE id = ${all[0]!.id} AND queue = 'emails'`;
			expect(back.map((row) => [JSON.parse(String(row.body)), row.attempts])).toEqual([
				[envelope("ada"), 0],
			]);

			// What isn't a Job stays where it can be read.
			expect(yield* jobs.retry({})).toBe(1);
			expect((yield* jobs.list()).map((job) => job.job)).toEqual(["(not a Job)"]);

			// Forgotten for good, and only a failed one.
			expect(yield* jobs.forget({ id: waiting!.id })).toBe(0);
			expect(yield* jobs.forget({ queue: "emails" })).toBe(0);
			expect(yield* jobs.forget({ queue: "sms" })).toBe(1);
			expect(yield* jobs.list()).toEqual([]);
		}),
	);
});
