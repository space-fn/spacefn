import { serialize } from "node:v8";

import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer, Schema } from "effect";
import { Job, Queue } from "spacefn";

import { consumeQueue, queueLayer } from "../../src/node/queue.ts";
import { SpaceState } from "../../src/node/state.ts";
import { captureLogs } from "../logs.ts";
import { build, stateAt } from "./helpers.ts";

const Emails = Queue.make("emails");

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

describe("queue", () => {
	it.live("runs Jobs, retries a failing one with its backoff, then keeps it as failed", () =>
		Effect.gen(function* () {
			const state = stateAt("queue.db");
			const q = yield* build(Queue, queueLayer.pipe(Layer.provide(state)));
			const emails = Emails.layer.pipe(Layer.provide(Layer.succeed(Queue, q)));
			yield* Send.dispatch({ to: "ada" }).pipe(Effect.provide(emails));
			yield* Send.dispatch({ to: "bad" }).pipe(Effect.provide(emails));
			expect((yield* Effect.flip(q.send("emails", { f: () => {} }))).message).toContain(
				"serialized as JSON: body.f is a function",
			);
			expect((yield* Effect.flip(q.send("emails", { at: new Date(0) }))).message).toContain(
				"body.at is a Date",
			);
			const services = Layer.merge(state, Layer.succeed(Queue, q));
			const fiber = yield* Effect.forkChild(
				Effect.provide(consumeQueue("emails", [Send]), services),
			);
			yield* Effect.sleep("3500 millis");
			yield* Fiber.interrupt(fiber);
			expect(seen).toEqual(["ada#1", "bad#1", "bad#2", "bad#3"]);
			expect(logged.filter((line) => line.includes("failed, retrying"))).toHaveLength(2);
			expect(logged.at(-1)).toContain('failed after 3 tries, moved to queue "emails-failed"');
			// Off its queue, and kept where nothing consumes it.
			const sql = yield* build(SpaceState, state);
			const rows = yield* sql<{ queue: string; body: string }>`SELECT queue, body FROM space_queue`;
			expect(rows.map((row) => row.queue)).toEqual(["emails-failed"]);
			expect(JSON.parse(rows[0]!.body)).toMatchObject({
				job: "Send",
				payload: { to: "bad" },
				failed: { attempts: 3, why: "failed" },
			});
		}).pipe(Effect.scoped),
	);

	it.live("runs up to the queue's concurrency at once, claiming at least that many", () =>
		Effect.gen(function* () {
			const state = stateAt("queue-concurrency.db");
			const q = yield* build(Queue, queueLayer.pipe(Layer.provide(state)));
			const Thumbs = Queue.make("thumbs", { concurrency: 12 });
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
			yield* Effect.provide(consumeQueue("thumbs", [Thumb], Effect.sleep("600 millis")), services);
			expect(most).toBe(12);
		}).pipe(Effect.scoped),
	);

	it.live("ends a Job that outruns its timeout, and goes on to the next", () =>
		Effect.gen(function* () {
			const state = stateAt("queue-timeout.db");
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
			yield* Effect.provide(consumeQueue("emails", [Stuck], Effect.sleep("600 millis")), services);
			expect(ran).toEqual(["#2"]);
			expect(logged.at(-1)).toContain("Job Stuck ran longer than 200ms after 1 tries, moved");
		}).pipe(Effect.scoped),
	);

	it.live("finishes the Job in hand when told to stop, and hands the rest back", () =>
		Effect.gen(function* () {
			const state = stateAt("queue-stop.db");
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
				Effect.provide(consumeQueue("emails", [Slow], until), state);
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

	it.live("drops a message stored as bytes, without deserializing it", () =>
		Effect.gen(function* () {
			const state = stateAt("queue-old.db");
			const sql = yield* build(SpaceState, state);
			const old = serialize({ job: "Send", payload: { to: "old" }, tries: 1, backoff: [] });
			yield* sql`
				INSERT INTO space_queue (id, queue, body, visible_at, sent_at)
				VALUES ('old', 'emails', ${new Uint8Array(old)}, 0, 0)`;
			yield* Effect.provide(consumeQueue("emails", [Send], Effect.sleep("200 millis")), state);
			expect(seen).not.toContain("old#1");
			expect(logged.at(-1)).toContain("message old is not a Job, dropped");
			expect(yield* sql`SELECT id FROM space_queue WHERE id = 'old'`).toEqual([]);
		}).pipe(Effect.scoped),
	);
});
