import { describe, expect, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Option, Scope, Stream } from "effect";
import { Bus } from "spacefn";

import { BUFFER, busLayer } from "../../src/node/bus.ts";
import { build, stateAt } from "./helpers.ts";

describe("bus", () => {
	it.live("Bus delivers across processes sharing the state database", () =>
		Effect.gen(function* () {
			const web = yield* build(Bus, busLayer.pipe(Layer.provide(stateAt("bus.db"))));
			const jobs = yield* build(Bus, busLayer.pipe(Layer.provide(stateAt("bus.db"))));
			yield* jobs.publish("todos", "before");
			const stream = yield* web.subscribe("todos");
			const received = yield* Effect.forkChild(Stream.runCollect(Stream.take(stream, 2)));
			yield* jobs.publish("todos", "changed");
			yield* web.publish("todos", "local");
			expect([...(yield* Fiber.join(received))].sort()).toEqual(["changed", "local"]);
		}).pipe(Effect.scoped),
	);

	it.live("keeps only the newest messages for a subscriber that doesn't read", () =>
		Effect.gen(function* () {
			const bus = yield* build(Bus, busLayer.pipe(Layer.provide(stateAt("bus-slow.db"))));
			const stream = yield* bus.subscribe("todos");
			for (let i = 0; i < BUFFER + 10; i++) yield* bus.publish("todos", String(i));
			const first = yield* Stream.runHead(stream);
			expect(first).toEqual(Option.some("10"));
		}).pipe(Effect.scoped),
	);

	it.live("Bus.join shows who is there across processes, and when they leave", () =>
		Effect.gen(function* () {
			const web = yield* build(Bus, busLayer.pipe(Layer.provide(stateAt("presence.db"))));
			const jobs = yield* build(Bus, busLayer.pipe(Layer.provide(stateAt("presence.db"))));
			const ann = yield* Scope.make();
			yield* jobs.join("room", '"ann"').pipe(Scope.provide(ann));
			const signals = yield* web.join("room", '"bob"');
			const seen = yield* Effect.forkChild(
				Stream.runCollect(
					Stream.take(
						Stream.filter(signals, (s) => s._tag !== "Join"),
						2,
					),
				),
			);
			yield* Effect.sleep("50 millis");
			yield* Scope.close(ann, Effect.void as never);
			const [sync, left] = yield* Fiber.join(seen);
			expect(sync?._tag === "Sync" && sync.entries.map((e) => e.member).sort()).toEqual([
				'"ann"',
				'"bob"',
			]);
			expect(left).toMatchObject({ _tag: "Leave", member: '"ann"' });
		}).pipe(Effect.scoped),
	);
});
