import { join } from "node:path";

import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";

import { isSesRecords, receiveSes, SES_INCOMING, type SesRecord } from "../../src/aws/inbox.ts";
import { bucketLayer } from "../../src/node/blob.ts";
import { Bucket } from "../../src/services/bucket.ts";
import type { ReceivedMail } from "../../src/services/mail/inbox.ts";
import { MailDriver, Inbox } from "../../src/services/mail/index.ts";
import { dir } from "../node/helpers.ts";

const Support = Inbox.make("support", {
	domain: "in.example.com",
	addresses: ["help@in.example.com"],
});

const RAW = "From: ada@example.org\r\nTo: help@in.example.com\r\nSubject: Hello\r\n\r\nHi\r\n";

const record = (messageId: string, recipients: string[]): SesRecord => ({
	eventSource: "aws:ses",
	ses: { mail: { messageId, source: "bounce@example.org" }, receipt: { recipients } },
});

const layer = Layer.merge(bucketLayer(join(dir, "ses-inbox")), MailDriver.memory);

describe("Inbox on AWS", () => {
	it("tells SES's records from SQS's", () => {
		expect(isSesRecords([record("m", ["help@in.example.com"])])).toBe(true);
		expect(isSesRecords([{ eventSource: "aws:sqs" }])).toBe(false);
		expect(isSesRecords([])).toBe(false);
	});

	it.effect("reads the mail SES stored, runs the handler and deletes SES's copy", () =>
		Effect.gen(function* () {
			const got: ReceivedMail[] = [];
			const forwarded: string[] = [];
			const handler = Support.handle((mail) =>
				Effect.gen(function* () {
					got.push(mail);
					// SES took the mail already: forwarding fails, a reject is only logged.
					yield* mail.reject("Not here");
					const error = yield* Effect.flip(mail.forward("ops@example.com"));
					forwarded.push(error._tag);
				}),
			);
			const bucket = (yield* Bucket).open("inbox-support");
			yield* bucket.put(`${SES_INCOMING}m1`, RAW);
			yield* receiveSes([handler], [record("m1", ["help+7@in.example.com"])]);
			expect(got.map((mail) => [mail.subject, mail.recipient])).toEqual([
				["Hello", "help+7@in.example.com"],
			]);
			expect(forwarded).toEqual(["InboxError"]);
			expect((yield* bucket.get(`${SES_INCOMING}m1`))._tag).toBe("None");
			expect((yield* bucket.get(got[0]!.key))._tag).toBe("Some");
			// Missing bytes or an unknown address are logged, never thrown.
			yield* receiveSes([handler], [record("gone", ["help@in.example.com"])]);
			yield* receiveSes([handler], [record("m2", ["sales@in.example.com"])]);
			expect(got).toHaveLength(1);
		}).pipe(Effect.provide(layer)),
	);
});
