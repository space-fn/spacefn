import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Layer } from "effect";
import { Queue } from "spacefn";
import { FailedJobs } from "spacefn/internal/runtime";

import { FailedStore, failedJobsLayer } from "../../src/bun/failed-jobs.ts";
import { QueueStore } from "../../src/bun/queue-store.ts";
import { queueLayer } from "../../src/bun/queue.ts";
import { build, freshQueue, queueStores } from "./helpers.ts";

// A real server, when one is given: SPACE_TEST_PG_URL=postgres://….
const pgUrl = process.env.SPACE_TEST_PG_URL;

const envelope = (to: string) => ({ job: "Send", payload: { to }, tries: 3, backoff: [] });
const failed = { at: 86_400_000, attempts: 3, why: "failed", error: "smtp down\n  at send" };

/** Where the given-up Jobs go: the Queue's own failed queues, or Postgres. */
const keepers: ReadonlyArray<readonly [name: string, open: () => Layer.Layer<never, unknown>]> = [
	["the failed queues", () => Layer.empty],
	...(pgUrl
		? [
				[
					"postgres",
					() =>
						FailedStore.postgres.pipe(
							Layer.provide(
								ConfigProvider.layer(ConfigProvider.fromUnknown({ DATABASE_URL: pgUrl })),
							),
						) as Layer.Layer<never, unknown>,
				] as const,
			]
		: []),
];

describe.each(queueStores)("failed Jobs on %s", (_, openStore) => {
	describe.each(keepers)("kept in %s", (keeper, openKeeper) => {
		it.live("lists the given-up Jobs and sends them back to their queue", () =>
			Effect.gen(function* () {
				const store = yield* build(QueueStore, openStore());
				const kept = yield* Layer.build(openKeeper());
				const services = Layer.merge(Layer.succeed(QueueStore, store), Layer.succeedContext(kept));
				const q = yield* build(Queue, queueLayer.pipe(Layer.provide(services)));
				const jobs = yield* build(FailedJobs, failedJobsLayer.pipe(Layer.provide(services)));
				const [emails, sms] = [freshQueue("emails"), freshQueue("sms")];
				const mine = <T extends { readonly queue: string }>(list: readonly T[]) =>
					list.filter((job) => job.queue === emails || job.queue === sms);
				yield* q.send(emails, envelope("waiting"));
				yield* q.send(`${emails}-failed`, { ...envelope("ada"), failed });
				yield* Effect.sleep("5 millis");
				yield* q.send(`${sms}-failed`, { ...envelope("bob"), failed });
				yield* Effect.sleep("5 millis");
				yield* q.send(`${sms}-failed`, "not a Job");
				if (keeper === "postgres") expect(yield* store.messages(`${emails}-failed`)).toEqual([]);

				const all = mine(yield* jobs.list());
				expect(all.map(({ queue, job, why }) => [queue, job, why])).toEqual([
					[emails, "Send", "failed"],
					[sms, "Send", "failed"],
					[sms, "(not a Job)", undefined],
				]);
				expect(all[0]).toMatchObject({
					at: 86_400_000,
					attempts: 3,
					error: "smtp down\n  at send",
				});
				expect(yield* jobs.list(emails)).toHaveLength(1);

				// An id of a Job that is still waiting isn't a failed one.
				const [waiting] = yield* store.messages(emails);
				expect(yield* jobs.retry({ id: waiting!.id })).toBe(0);
				expect(yield* jobs.retry({ id: all[0]!.id })).toBe(1);
				const back = yield* store.claim(emails, Date.now(), Date.now() + 1000, 10);
				expect(back.map((message) => [JSON.parse(message.body!), message.attempts])).toEqual([
					[envelope("waiting"), 1],
					[envelope("ada"), 1],
				]);

				// What isn't a Job stays where it can be read.
				expect(yield* jobs.retry({ queue: sms })).toBe(1);
				expect(mine(yield* jobs.list()).map((job) => job.job)).toEqual(["(not a Job)"]);

				// Forgotten for good, and only a failed one.
				expect(yield* jobs.forget({ id: waiting!.id })).toBe(0);
				expect(yield* jobs.forget({ queue: emails })).toBe(0);
				expect(yield* jobs.forget({ queue: sms })).toBe(1);
				expect(mine(yield* jobs.list())).toEqual([]);
			}).pipe(Effect.scoped),
		);
	});
});
