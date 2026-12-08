import { describe, expect, it } from "@effect/vitest";

import { failedSqsQueuesOf } from "../../src/infra/failed-aws.ts";

const prefix = "shop-prod-";
const url = (name: string) => `https://sqs.eu-west-1.amazonaws.com/123456789012/${name}`;
const urls = [
	url("shop-prod-emails"),
	url("shop-prod-emails-failed"),
	url("shop-prod-billing-failed"),
	url("shop-dev-emails-failed"),
	url("other-prod-emails-failed"),
];

describe("failedSqsQueuesOf", () => {
	it("finds the stage's failed queues, with the queue each sends back to", () => {
		expect(failedSqsQueuesOf(prefix, urls, undefined)).toEqual([
			{
				queue: "emails",
				failedUrl: url("shop-prod-emails-failed"),
				queueUrl: url("shop-prod-emails"),
			},
			{ queue: "billing", failedUrl: url("shop-prod-billing-failed"), queueUrl: undefined },
		]);
	});

	it("keeps to one queue when given", () => {
		expect(failedSqsQueuesOf(prefix, urls, "billing").map((ref) => ref.queue)).toEqual(["billing"]);
		expect(failedSqsQueuesOf(prefix, urls, "nope")).toEqual([]);
	});
});
