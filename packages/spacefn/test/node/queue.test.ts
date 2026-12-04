import { describe, expect, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Schema } from "effect";
import { Job, Queue } from "spacefn";

import { consumeQueue, queueLayer } from "../../src/node/queue.ts";
import { captureLogs } from "../logs.ts";
import { build, stateAt } from "./helpers.ts";

const Emails = Queue.make("emails");

const logged = captureLogs(/Job Send (failed, retrying|failed after)/);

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
	it.live("runs Jobs, retries a failing one with its backoff, then drops it", () =>
		Effect.gen(function* () {
			const state = stateAt("queue.db");
			const q = yield* build(Queue, queueLayer.pipe(Layer.provide(state)));
			const emails = Emails.layer.pipe(Layer.provide(Layer.succeed(Queue, q)));
			yield* Send.dispatch({ to: "ada" }).pipe(Effect.provide(emails));
			yield* Send.dispatch({ to: "bad" }).pipe(Effect.provide(emails));
			expect((yield* Effect.flip(q.send("emails", { f: () => {} }))).message).toContain(
				"serialized",
			);
			const fiber = yield* Effect.forkChild(Effect.provide(consumeQueue("emails", [Send]), state));
			yield* Effect.sleep("3500 millis");
			yield* Fiber.interrupt(fiber);
			expect(seen).toEqual(["ada#1", "bad#1", "bad#2", "bad#3"]);
			expect(logged.filter((line) => line.includes("failed, retrying"))).toHaveLength(2);
			expect(logged.at(-1)).toContain("failed after 3 tries, dropped");
		}).pipe(Effect.scoped),
	);
});
