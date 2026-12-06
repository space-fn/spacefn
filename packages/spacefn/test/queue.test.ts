import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { delayMillis, Queue, QueueInbox } from "../src/services/queue.ts";

describe("Queue.memory", () => {
	it.effect("records sent messages with their queue and delay", () =>
		Effect.gen(function* () {
			const queue = yield* Queue;
			yield* queue.send("emails", { to: "a@example.com" });
			yield* queue.send("thumbnails", { id: 7 }, { delay: "30 seconds" });
			expect(yield* (yield* QueueInbox).messages).toEqual([
				{ queue: "emails", body: { to: "a@example.com" }, delay: undefined },
				{ queue: "thumbnails", body: { id: 7 }, delay: "30 seconds" },
			]);
		}).pipe(Effect.provide(Queue.memory)),
	);

	it.effect("take drains one queue and leaves the others", () =>
		Effect.gen(function* () {
			const queue = yield* Queue;
			const inbox = yield* QueueInbox;
			yield* queue.send("emails", 1);
			yield* queue.send("other", 2);
			yield* queue.send("emails", 3);
			expect(yield* inbox.take("emails")).toEqual([1, 3]);
			expect(yield* inbox.take("emails")).toEqual([]);
			expect((yield* inbox.messages).map((m) => m.queue)).toEqual(["other"]);
		}).pipe(Effect.provide(Queue.memory)),
	);

	it.effect("stores a copy, so later changes by the sender don't leak in", () =>
		Effect.gen(function* () {
			const body = { n: 1 };
			yield* (yield* Queue).send("q", body);
			body.n = 2;
			expect(yield* (yield* QueueInbox).take("q")).toEqual([{ n: 1 }]);
		}).pipe(Effect.provide(Queue.memory)),
	);

	it.effect("refuses a body that isn't JSON data, and says where", () =>
		Effect.gen(function* () {
			const queue = yield* Queue;
			const refused = (body: unknown) => Effect.map(Effect.flip(queue.send("q", body)), String);
			expect(yield* Effect.flip(queue.send("q", { run: () => 1 }))).toMatchObject({
				_tag: "QueueError",
				queue: "q",
			});
			expect(yield* refused({ run: () => 1 })).toContain("body.run is a function");
			expect(yield* refused({ sent: [{ at: new Date(0) }] })).toContain(
				"body.sent[0].at is a Date",
			);
			expect(yield* refused({ ids: new Set([1]) })).toContain("body.ids is a Set");
			expect(yield* refused({ n: Number.NaN })).toContain("body.n is NaN");
			expect(yield* refused([1, undefined])).toContain("body[1] is undefined");
			expect(yield* refused(10n)).toContain("body is a bigint");
			// As in JSON, a key without a value is left out.
			yield* queue.send("q", { a: 1, b: undefined, c: null });
			expect(yield* (yield* QueueInbox).take("q")).toEqual([{ a: 1, c: null }]);
		}).pipe(Effect.provide(Queue.memory)),
	);

	it.effect("fails a delay longer than the Platform holds a message", () =>
		Effect.gen(function* () {
			expect(yield* delayMillis("q", undefined, 900_000)).toBe(0);
			expect(yield* delayMillis("q", { delay: "15 minutes" }, 900_000)).toBe(900_000);
			expect(yield* delayMillis("q", { delay: "1 day" })).toBe(86_400_000);
			const error = yield* Effect.flip(delayMillis("q", { delay: "1 day" }, 900_000));
			expect(error.message).toContain("more than this Platform holds a message");
		}),
	);
});
