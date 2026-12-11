import { describe, expect, it } from "@effect/vitest";
import { Effect, Fiber, Ref, Schema, Stream } from "effect";

import { Bus as Typed } from "../src/services/bus-make.ts";
import { Bus } from "../src/services/bus.ts";

describe("Bus.memory", () => {
	it.effect("delivers messages published after subscribing, in order", () =>
		Effect.gen(function* () {
			const bus = yield* Bus;
			const stream = yield* bus.subscribe("todos");
			// Published before anyone reads the stream, but after subscribing: still delivered.
			yield* bus.publish("todos", "a");
			yield* bus.publish("todos", "b");
			const received = yield* Stream.runCollect(Stream.take(stream, 2));
			expect(received).toEqual(["a", "b"]);
		}).pipe(Effect.scoped, Effect.provide(Bus.memory)),
	);

	it.effect("fans out to every subscriber of a topic and keeps topics apart", () =>
		Effect.gen(function* () {
			const bus = yield* Bus;
			const first = yield* bus.subscribe("room:1");
			const second = yield* bus.subscribe("room:1");
			const other = yield* bus.subscribe("room:2");
			const otherFiber = yield* Effect.forkScoped(Stream.runCollect(Stream.take(other, 1)));
			yield* bus.publish("room:1", "hello");
			yield* bus.publish("room:2", "only-2");
			expect(yield* Stream.runCollect(Stream.take(first, 1))).toEqual(["hello"]);
			expect(yield* Stream.runCollect(Stream.take(second, 1))).toEqual(["hello"]);
			expect(yield* Fiber.join(otherFiber)).toEqual(["only-2"]);
		}).pipe(Effect.scoped, Effect.provide(Bus.memory)),
	);

	it.effect("publishing with no subscribers is a no-op", () =>
		Effect.gen(function* () {
			const bus = yield* Bus;
			yield* bus.publish("nobody", "x");
			const stream = yield* bus.subscribe("nobody");
			yield* bus.publish("nobody", "y");
			expect(yield* Stream.runCollect(Stream.take(stream, 1))).toEqual(["y"]);
		}).pipe(Effect.scoped, Effect.provide(Bus.memory)),
	);

	it.effect("watch reruns an effect after each message on its topics", () =>
		Effect.gen(function* () {
			const runs = yield* Ref.make(0);
			const seen = yield* Bus.watch(
				["a", "b"],
				Ref.updateAndGet(runs, (n) => n + 1),
			).pipe(
				// Each result triggers the next message, alternating topics.
				Stream.tap((n) => Bus.publish(n % 2 === 1 ? "a" : "b", "changed")),
				Stream.take(3),
				Stream.runCollect,
			);
			expect(seen).toEqual([1, 2, 3]);
		}).pipe(Effect.provide(Bus.memory)),
	);
});

describe("Bus.make", () => {
	const Moved = Typed.make("moved", {
		message: Schema.Struct({ x: Schema.Number, at: Schema.Date }),
	});

	it.effect("publishes and subscribes through the message's Schema", () =>
		Effect.gen(function* () {
			const messages = yield* Moved.subscribe;
			const at = new Date("2026-01-02T03:04:05.000Z");
			yield* Moved.publish({ x: 1, at });
			expect(yield* Stream.runCollect(Stream.take(messages, 1))).toEqual([{ x: 1, at }]);
		}).pipe(Effect.scoped, Effect.provide(Bus.memory)),
	);

	it.effect("skips a message that doesn't decode", () =>
		Effect.gen(function* () {
			const messages = yield* Moved.subscribe;
			yield* Bus.publish("bus:moved", "{}");
			yield* Moved.publish({ x: 2, at: new Date(0) });
			expect(yield* Stream.runCollect(Stream.take(messages, 1))).toEqual([
				{ x: 2, at: new Date(0) },
			]);
		}).pipe(Effect.scoped, Effect.provide(Bus.memory)),
	);
});
