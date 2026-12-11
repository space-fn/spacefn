import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { jsonLogs, logFailure } from "../src/logs.ts";
import { captureLogs } from "./logs.ts";

const lines = captureLogs(/^\{"time"/);
const parsed = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);

class Boom extends Error {}

describe("jsonLogs", () => {
	it.live("writes time, level and message on one line", () =>
		Effect.gen(function* () {
			yield* Effect.logWarning("Disk", "low").pipe(Effect.provide(jsonLogs));
			expect(lines).toHaveLength(1);
			const [log] = parsed();
			expect(log).toEqual({ time: expect.any(String), level: "warning", message: "Disk low" });
			expect(new Date(log!.time as string).toISOString()).toBe(log!.time);
		}),
	);

	it.live("adds the span's ids and the annotations", () =>
		Effect.gen(function* () {
			yield* Effect.logInfo("Paid").pipe(
				Effect.annotateLogs({ shop: "s1" }),
				Effect.withSpan("Job Charge"),
				Effect.provide(jsonLogs),
			);
			const [log] = parsed();
			expect(log).toMatchObject({
				level: "info",
				message: "Paid",
				trace_id: expect.stringMatching(/^\w+$/),
				span_id: expect.stringMatching(/^\w+$/),
				annotations: { shop: "s1" },
			});
		}),
	);

	it.live("logs a failure at error with the pretty cause and its stack", () =>
		Effect.gen(function* () {
			yield* Effect.die(new Boom("charge declined")).pipe(
				Effect.tapCause((cause) => Effect.logError("Job Charge failed", cause)),
				Effect.exit,
				Effect.provide(jsonLogs),
			);
			expect(lines).toHaveLength(1);
			const [log] = parsed();
			expect(log).toMatchObject({ level: "error", message: "Job Charge failed" });
			expect(log!.cause).toContain("charge declined");
			expect(log!.cause).toMatch(/json-logs\.test\.ts/);
		}),
	);
});

describe("logFailure", () => {
	it("writes a JSON line with the pretty cause", () => {
		logFailure("Boot failed", new Boom("no database"));
		const [log] = parsed();
		expect(log).toMatchObject({ level: "error", message: "Boot failed" });
		expect(log!.cause).toContain("no database");
	});

	it("leaves the cause out without an error", () => {
		logFailure("Boot failed: [DB_START] Database main didn't start");
		expect(parsed()).toEqual([
			{
				time: expect.any(String),
				level: "error",
				message: "Boot failed: [DB_START] Database main didn't start",
			},
		]);
	});
});
