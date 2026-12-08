// Mail an Inbox receives on AWS: SES's receipt rule stores it in the Inbox's
// bucket under `incoming/<messageId>`, then invokes the Function with the
// receipt, which carries no body. SES has already accepted the mail by then.
import { Effect, Option } from "effect";
import { Bucket } from "spacefn";
import { handlerFor, receiveMail, type InboxHandler } from "spacefn/internal/runtime";

/** Where the receipt rule's S3 action puts each mail, before the Inbox keeps it. */
export const SES_INCOMING = "incoming/";

/** One mail in SES's event to a Lambda action; the parts the Function reads. */
export interface SesRecord {
	readonly eventSource: "aws:ses";
	readonly ses: {
		readonly mail: { readonly messageId: string; readonly source: string };
		/** The recipients the receipt rule matched: the Inbox's addresses. */
		readonly receipt: { readonly recipients: readonly string[] };
	};
}

export const isSesRecords = (records: readonly unknown[]): records is readonly SesRecord[] =>
	records.length > 0 &&
	records.every((record) => (record as { eventSource?: unknown }).eventSource === "aws:ses");

/**
 * Hands each mail to the Inbox handler of each recipient, then deletes what SES
 * stored. It never fails: there is no one to bounce to. A reject is only logged,
 * and forward fails, since SES has taken the mail already.
 */
export const receiveSes = (handlers: readonly InboxHandler[], records: readonly SesRecord[]) =>
	Effect.forEach(
		records,
		({ ses: { mail, receipt } }) =>
			Effect.gen(function* () {
				const inbox = receipt.recipients
					.map((to) => handlerFor(handlers, to)?.inbox)
					.find((found) => found !== undefined);
				if (!inbox)
					return yield* Effect.logWarning(`No Inbox handler for ${receipt.recipients.join(", ")}`);
				const bucket = (yield* Bucket).open(inbox.bucket);
				const key = SES_INCOMING + mail.messageId;
				const stored = yield* bucket.get(key);
				if (Option.isNone(stored))
					return yield* Effect.logWarning(`SES's copy of mail ${mail.messageId} isn't in ${key}`);
				for (const to of receipt.recipients)
					yield* receiveMail(handlers, {
						from: mail.source,
						to,
						raw: stored.value.body,
						forward: (address) =>
							Effect.fail(`Forwarding to ${address} isn't supported on AWS: SES took the mail`),
						reject: (reason) =>
							Effect.logWarning(`Mail to ${to} not bounced, SES took it already: ${reason}`),
					});
				// The Inbox kept its own copy; the incoming one has done its job.
				yield* bucket.delete(key);
			}).pipe(
				Effect.catchCause((cause) => Effect.logError("The mail wasn't received", cause)),
				Effect.withSpan("inbox.ses", { attributes: { "inbox.message_id": mail.messageId } }),
			),
		{ discard: true },
	);
