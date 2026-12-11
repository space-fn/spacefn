import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer, Schema } from "effect";
import { Job, Queue } from "spacefn";

import { QueueStore } from "../../src/bun/queue-store.ts";
import { consumeQueue, queueLayer } from "../../src/bun/queue.ts";
import { captureLogs } from "../logs.ts";
import { build, freshQueue, queueStores } from "./helpers.ts";

const emailsName = freshQueue("emails");
const Emails = Queue.make(emailsName);

const logged = captureLogs(/Job (Send|Stuck) (failed|ran longer)/, /is not a Job, dropped/);

const seen: string[] = [];
class Send extends Job.Class<Send>("Send")(
	{ to: Schema.String },
	{ queue: Emails, tries: 3, backoff: "100 millis" },
	({ to }, run) =>
		Effect.sync(() => void seen.push(`${to}#${run.attempts}`)).pipe(
			Effect.andThen(to === "bad" ? Effect.fail("smtp down") : Effect.void),
		),
) {}

/** Drops the given-up Jobs a test left, since a Redis server outlives the tests. */
const clearFailed = (store: QueueStore["Service"]) =>
	Effect.gen(function* () {
		for (const message of yield* store.messages(`${emailsName}-failed`))
			yield* store.remove(`${emailsName}-failed`, message.id);
	});

describe.each(queueStores)("queue on %s", (_, open) => {
	it.live("runs Jobs, retries a failing one with its backoff, then keeps it as failed", () =>
		Effect.gen(function* () {
			seen.length = 0;
			const state = Layer.succeed(QueueStore, yield* build(QueueStore, open()));
			const q = yield* build(Queue, queueLayer.pipe(Layer.provide(state)));
			const emails = Emails.layer.pipe(Layer.provide(Layer.succeed(Queue, q)));
			yield* Send.dispatch({ to: "ada" }).pipe(Effect.provide(emails));
			yield* Send.dispatch({ to: "bad" }).pipe(Effect.provide(emails));
			expect((yield* Effect.flip(q.send(emailsName, { f: () => {} }))).message).toContain(
				"serialized as JSON: body.f is a function",
			);
			expect((yield* Effect.flip(q.send(emailsName, { at: new Date(0) }))).message).toContain(
				"body.at is a Date",
			);
			const services = Layer.merge(state, Layer.succeed(Queue, q));
			const fiber = yield* Effect.forkChild(
				Effect.provide(consumeQueue(emailsName, [Send]), services),
			);
			yield* Effect.sleep("3500 millis");
			yield* Fiber.interrupt(fiber);
			expect(seen).toEqual(["ada#1", "bad#1", "bad#2", "bad#3"]);
			expect(logged.filter((line) => line.includes("failed, retrying"))).toHaveLength(2);
			expect(logged.at(-1)).toContain(
				`failed after 3 tries, moved to queue "${emailsName}-failed"`,
			);
			// Off its queue, and kept where nothing consumes it.
			const store = yield* build(QueueStore, state);
			expect(yield* store.messages(emailsName)).toEqual([]);
			const failed = yield* store.messages(`${emailsName}-failed`);
			expect(failed).toHaveLength(1);
			expect(JSON.parse(failed[0]!.body!)).toMatchObject({
				job: "Send",
				payload: { to: "bad" },
				failed: { attempts: 3, why: "failed" },
			});
			yield* clearFailed(store);
		}).pipe(Effect.scoped),
	);

	it.live("runs up to the queue's concurrency at once, claiming at least that many", () =>
		Effect.gen(function* () {
			const state = Layer.succeed(QueueStore, yield* build(QueueStore, open()));
			const q = yield* build(Queue, queueLayer.pipe(Layer.provide(state)));
			const thumbsName = freshQueue("thumbs");
			const Thumbs = Queue.make(thumbsName, { concurrency: 12 });
			let running = 0;
			let most = 0;
			class Thumb extends Job.Class<Thumb>("Thumb")({ n: Schema.Number }, { queue: Thumbs }, () =>
				Effect.gen(function* () {
					most = Math.max(most, ++running);
					yield* Effect.sleep("200 millis");
					running--;
				}),
			) {}
			const thumbs = Thumbs.layer.pipe(Layer.provide(Layer.succeed(Queue, q)));
			for (let n = 0; n < 13; n++) yield* Thumb.dispatch({ n }).pipe(Effect.provide(thumbs));
			const services = Layer.merge(state, Layer.succeed(Queue, q));
			yield* Effect.provide(
				consumeQueue(thumbsName, [Thumb], Effect.sleep("600 millis")),
				services,
			);
			expect(most).toBe(12);
		}).pipe(Effect.scoped),
	);

	it.live("ends a Job that outruns its timeout, and goes on to the next", () =>
		Effect.gen(function* () {
			const state = Layer.succeed(QueueStore, yield* build(QueueStore, open()));
			const q = yield* build(Queue, queueLayer.pipe(Layer.provide(state)));
			const ran: string[] = [];
			class Stuck extends Job.Class<Stuck>("Stuck")(
				{ n: Schema.Number },
				{ queue: Emails, tries: 1, timeout: "200 millis" },
				({ n }) => (n === 1 ? Effect.never : Effect.sync(() => void ran.push(`#${n}`))),
			) {}
			const services = Layer.merge(state, Layer.succeed(Queue, q));
			const emails = Emails.layer.pipe(Layer.provide(Layer.succeed(Queue, q)));
			yield* Stuck.dispatch({ n: 1 }).pipe(Effect.provide(emails));
			yield* Stuck.dispatch({ n: 2 }).pipe(Effect.provide(emails));
			yield* Effect.provide(
				consumeQueue(emailsName, [Stuck], Effect.sleep("600 millis")),
				services,
			);
			expect(ran).toEqual(["#2"]);
			expect(logged.at(-1)).toContain("Job Stuck ran longer than 200ms after 1 tries, moved");
			yield* clearFailed(yield* build(QueueStore, state));
		}).pipe(Effect.scoped),
	);

	it.live("finishes the Job in hand when told to stop, and hands the rest back", () =>
		Effect.gen(function* () {
			const state = Layer.succeed(QueueStore, yield* build(QueueStore, open()));
			const q = yield* build(Queue, queueLayer.pipe(Layer.provide(state)));
			const done: string[] = [];
			class Slow extends Job.Class<Slow>("Slow")({ n: Schema.Number }, { queue: Emails }, ({ n }) =>
				Effect.sleep("400 millis").pipe(Effect.andThen(Effect.sync(() => void done.push(`#${n}`)))),
			) {}
			const emails = Emails.layer.pipe(Layer.provide(Layer.succeed(Queue, q)));
			yield* Slow.dispatch({ n: 1 }).pipe(Effect.provide(emails));
			yield* Slow.dispatch({ n: 2 }).pipe(Effect.provide(emails));
			const stop = yield* Deferred.make<void>();
			const consume = (until: Effect.Effect<void>) =>
				Effect.provide(consumeQueue(emailsName, [Slow], until), state);
			const fiber = yield* Effect.forkChild(consume(Deferred.await(stop)));
			yield* Effect.sleep("150 millis");
			yield* Deferred.succeed(stop, undefined);
			// Ends by itself: the first Job ran to its end, the second wasn't started.
			yield* Fiber.join(fiber);
			expect(done).toEqual(["#1"]);
			// The second is due at once for the next consumer, as its first attempt.
			const next = yield* Effect.forkChild(consume(Effect.sleep("300 millis")));
			yield* Fiber.join(next);
			expect(done).toEqual(["#1", "#2"]);
		}).pipe(Effect.scoped),
	);

	it.live("drops a message that isn't JSON", () =>
		Effect.gen(function* () {
			seen.length = 0;
			const store = yield* build(QueueStore, open());
			const state = Layer.succeed(QueueStore, store);
			yield* store.send(emailsName, "{not json", 0, 0, "old");
			yield* Effect.provide(consumeQueue(emailsName, [Send], Effect.sleep("200 millis")), state);
			expect(seen).toEqual([]);
			expect(logged.at(-1)).toContain("message old is not a Job, dropped");
			expect(yield* store.messages(emailsName)).toEqual([]);
		}).pipe(Effect.scoped),
	);
});
