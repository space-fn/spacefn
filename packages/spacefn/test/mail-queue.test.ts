import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";

import { runEnvelope } from "../src/jobs/job.ts";
import {
	Mail,
	Mailable,
	MailOutbox,
	queuedMailJobs,
	MailDriver,
} from "../src/services/mail/index.ts";
import { Queue, QueueInbox } from "../src/services/queue.ts";

const Emails = Queue.make("emails");

class WelcomeMail extends Mailable.Class<WelcomeMail>("WelcomeMail")(
	{ joined: Schema.Date },
	{
		queue: Emails,
		subject: (mail) => `Welcome, since ${mail.joined.getUTCFullYear()}`,
		view: (h) => h.p("Hi"),
	},
) {}

class NowMail extends Mailable.Class<NowMail>("NowMail")(
	{},
	{ subject: () => "Now", view: (h) => h.p("Now") },
) {}

const services = Layer.mergeAll(
	Emails.layer.pipe(Layer.provideMerge(Queue.memory)),
	MailDriver.memory,
);

describe("Mail.queue", () => {
	it.effect(
		"queues a Mailable's encoded fields, and its queue's Job sends it keyed by the message's id",
		() =>
			Effect.gen(function* () {
				yield* Mail.queue(new WelcomeMail({ joined: new Date("2024-05-01T00:00:00Z") }), {
					to: "ada@example.com",
				});
				const [queued] = yield* (yield* QueueInbox).messages;
				expect(queued?.queue).toBe("emails");
				expect(queued?.body).toMatchObject({
					job: "SendMail:emails",
					payload: {
						mailable: "WelcomeMail",
						mail: { joined: "2024-05-01T00:00:00.000Z" },
						recipients: { to: "ada@example.com" },
					},
				});
				const jobs = queuedMailJobs();
				expect(jobs.map((job) => job.tag)).toContain("SendMail:emails");
				expect(yield* runEnvelope("emails", jobs, queued?.body, { id: "m1", attempts: 1 })).toBe(
					"done",
				);
				const [sent] = yield* (yield* MailOutbox).sent;
				expect(sent).toMatchObject({
					to: ["ada@example.com"],
					subject: "Welcome, since 2024",
					mailable: "WelcomeMail",
					idempotencyKey: "m1",
				});
			}).pipe(Effect.provide(services)),
	);

	it.effect("refuses a Mailable whose class names no queue", () =>
		Effect.gen(function* () {
			// @ts-expect-error -- NowMail's class has no { queue }.
			expect(() => Mail.queue(new NowMail({}), { to: "ada@example.com" })).toBeTypeOf("function");
			const unqueued = new NowMail({}) as unknown as WelcomeMail;
			const error = yield* Effect.flip(Mail.queue(unqueued, { to: "ada@example.com" }));
			expect(error.message).toContain("NowMail names no queue");
			expect(yield* (yield* QueueInbox).messages).toEqual([]);
		}).pipe(Effect.provide(services)),
	);

	it.effect("sends now to the recipients of the send", () =>
		Effect.gen(function* () {
			yield* Mail.send(new NowMail({}), { to: "ada@example.com", cc: ["bo@example.com"] });
			const [sent] = yield* (yield* MailOutbox).sent;
			expect(sent).toMatchObject({ to: ["ada@example.com"], cc: ["bo@example.com"] });
		}).pipe(Effect.provide(MailDriver.memory)),
	);
});
