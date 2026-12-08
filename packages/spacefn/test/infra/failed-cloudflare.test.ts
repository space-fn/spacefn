import { describe, expect, it } from "@effect/vitest";

import { failedQueuesOf } from "../../src/infra/failed-cloudflare.ts";
import { describeFailed, retriedJob, storedJob } from "../../src/jobs/failed.ts";

const prefix = "shop-prod-";
const all = [
	{ queueId: "q1", queueName: "shop-prod-emails" },
	{ queueId: "q2", queueName: "shop-prod-emails-failed" },
	{ queueId: "q3", queueName: "shop-prod-billing-failed" },
	{ queueId: "q4", queueName: "shop-dev-emails-failed" },
	{ queueId: "q5", queueName: "other-prod-emails-failed" },
];

describe("failedQueuesOf", () => {
	it("finds the stage's failed queues, with the queue each sends back to", () => {
		expect(failedQueuesOf(prefix, all, undefined)).toEqual([
			{ queue: "emails", failedId: "q2", queueId: "q1" },
			{ queue: "billing", failedId: "q3", queueId: undefined },
		]);
	});

	it("keeps to one queue when given", () => {
		expect(failedQueuesOf(prefix, all, "billing")).toEqual([
			{ queue: "billing", failedId: "q3", queueId: undefined },
		]);
		expect(failedQueuesOf(prefix, all, "nope")).toEqual([]);
	});
});

describe("a pulled failed Job", () => {
	const body = JSON.stringify({
		job: "SendWelcome",
		payload: { to: "a@b.c" },
		tries: 3,
		backoff: "exponential",
		failed: { at: 1_700_000_000_000, attempts: 3, why: "gave up", error: "Error: boom\n  at x" },
	});

	it("is described from its body", () => {
		expect(describeFailed("m1", "emails", body)).toEqual({
			id: "m1",
			queue: "emails",
			job: "SendWelcome",
			at: 1_700_000_000_000,
			attempts: 3,
			why: "gave up",
			error: "Error: boom\n  at x",
		});
		expect(describeFailed("m2", "emails", "not json").job).toBe("(not a Job)");
	});

	it("goes back without why it failed", () => {
		expect(retriedJob(storedJob(body)!)).toEqual({
			job: "SendWelcome",
			payload: { to: "a@b.c" },
			tries: 3,
			backoff: "exponential",
		});
		expect(storedJob("[oops")).toBeUndefined();
	});
});
