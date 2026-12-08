import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";

import { runEnvelope } from "../src/jobs/job.ts";
import { Mail, Mailable, MailOutbox } from "../src/services/mail/index.ts";
import { Queue, QueueInbox } from "../src/services/queue.ts";

class WelcomeMail extends Mailable.Class<WelcomeMail>("WelcomeMail")(
	{ to: Schema.String, joined: Schema.Date },
	{
		subject: (mail) => `Welcome, since ${mail.joined.getUTCFullYear()}`,
		view: (h) => h.p("Hi"),
	},
) {}

class OtherMail extends Mailable.Class<OtherMail>("OtherMail")(
	{ to: Schema.String },
	{ subject: () => "Other", view: (h) => h.p("Other") },
) {}

const Emails = Queue.make("emails");
const SendMail = Mail.job({ queue: Emails, mailables: [WelcomeMail], tries: 2 });
const services = Layer.mergeAll(Emails.layer.pipe(Layer.provideMerge(Queue.memory)), Mail.memory);

describe("Mail.job", () => {
	it.effect("queues a Mailable's encoded fields, and sends it keyed by the message's id", () =>
		Effect.gen(function* () {
			yield* SendMail.send(
				new WelcomeMail({ to: "ada@example.com", joined: new Date("2024-05-01T00:00:00Z") }),
			);
			const [queued] = yield* (yield* QueueInbox).messages;
			expect(queued?.queue).toBe("emails");
			expect(queued?.body).toMatchObject({
				job: "SendMail:emails",
				payload: {
					mailable: "WelcomeMail",
					mail: { to: "ada@example.com", joined: "2024-05-01T00:00:00.000Z" },
				},
				tries: 2,
			});
			expect(
				yield* runEnvelope("emails", [SendMail], queued?.body, { id: "m1", attempts: 1 }),
			).toBe("done");
			const [sent] = yield* (yield* MailOutbox).sent;
			expect(sent).toMatchObject({
				to: ["ada@example.com"],
				subject: "Welcome, since 2024",
				mailable: "WelcomeMail",
				idempotencyKey: "m1",
			});
		}).pipe(Effect.provide(services)),
	);

	it.effect("refuses a Mailable it doesn't list", () =>
		Effect.gen(function* () {
			// @ts-expect-error -- OtherMail isn't in mailables.
			const error = yield* Effect.flip(SendMail.send(new OtherMail({ to: "ada@example.com" })));
			expect(error.message).toContain("Mail.job doesn't send OtherMail");
			expect(yield* (yield* QueueInbox).messages).toEqual([]);
		}).pipe(Effect.provide(services)),
	);

	it("refuses two Mailables of one name", () => {
		expect(() => Mail.job({ queue: Emails, mailables: [WelcomeMail, WelcomeMail] })).toThrow(
			"two of mailables are named WelcomeMail",
		);
	});
});
