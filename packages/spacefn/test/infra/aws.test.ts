import { Effect, Exit } from "effect";
import { describe, expect, it } from "vitest";

import { awsScaling } from "../../src/infra/aws.ts";

const scaling = (concurrency: number | undefined) =>
	Effect.runSyncExit(awsScaling({ name: "emails", binding: "EMAILS_QUEUE", concurrency }));

describe("the AWS Platform's queue consumers", () => {
	it("caps a queue's batches at its concurrency, or leaves Lambda's default", () => {
		expect(scaling(5)).toEqual(Exit.succeed({ scalingConfig: { MaximumConcurrency: 5 } }));
		expect(scaling(undefined)).toEqual(Exit.succeed({}));
	});

	it("stops the deploy at concurrency 1, pointing to Unique jobs", () => {
		const exit = scaling(1);
		expect(Exit.isFailure(exit)).toBe(true);
		expect(JSON.stringify(exit)).toMatch(/DEPLOY_QUEUE_CONCURRENCY/);
		expect(JSON.stringify(exit)).toMatch(/Unique job/);
	});
});
