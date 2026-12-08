import { Effect, Exit } from "effect";
import { describe, expect, it } from "vitest";

import { sesReceives } from "../../src/infra/aws-inbox.ts";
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

describe("the AWS Platform's Inboxes", () => {
	it("stops the deploy in a region where SES doesn't receive mail", () => {
		expect(Effect.runSyncExit(sesReceives("eu-west-1", { name: "support" }))).toEqual(
			Exit.succeed(undefined),
		);
		const exit = Effect.runSyncExit(sesReceives("ap-east-1", { name: "support" }));
		expect(Exit.isFailure(exit)).toBe(true);
		expect(JSON.stringify(exit)).toMatch(/DEPLOY_INBOX_REGION/);
		expect(JSON.stringify(exit)).toMatch(/support can't receive mail in ap-east-1/);
	});
});
