import { Effect, Schema } from "effect";

import { Class, type AnyJob, type DispatchOptions, type JobRun } from "../../jobs/job.ts";
import { INFRA } from "../../resource.ts";
import type { QueueError, QueueResource } from "../queue.ts";
import { MailError } from "./message.ts";
import { infoOf, mailableTag, queuedMailables, type Recipients } from "./render.ts";

const fields = { mailable: Schema.String, mail: Schema.Unknown, recipients: Schema.Unknown };

type Send = (
	mail: object,
	recipients: Recipients,
	run: JobRun,
) => Effect.Effect<void, MailError, any>;

/** The one Job per queue that sends the Mailables naming it, made once. */
const jobs = new Map<string, AnyJob>();

const codecOf = (queue: string, tag: string) => {
	const mailable = queuedMailables().get(queue)?.get(tag);
	// As JSON, so a Date or a bigint field survives the queue.
	return mailable && (Schema.toCodecJson(mailable) as unknown as Schema.Codec<object, unknown>);
};

/**
 * The Job that sends the Mailables naming `queue`. `send` comes from the
 * caller, so `mail/index.ts` and this file don't import each other.
 */
export const mailJob = (queue: QueueResource<string>, send: Send): AnyJob => {
	const name = queue[INFRA].name;
	const made = jobs.get(name);
	if (made) return made;
	const Job = Class(`SendMail:${name}`)(fields, { queue }, ({ mailable, mail, recipients }, run) =>
		Effect.gen(function* () {
			const schema = codecOf(name, mailable);
			if (schema === undefined)
				return yield* new MailError({
					message: `${mailable} doesn't name the ${name} queue, or its module isn't loaded`,
				});
			const decoded = yield* Schema.decodeUnknownEffect(schema)(mail).pipe(
				Effect.mapError(
					(cause) => new MailError({ message: `${mailable} can't be read back`, cause }),
				),
			);
			yield* send(decoded, recipients as Recipients, run);
		}),
	) as unknown as AnyJob;
	jobs.set(name, Job);
	return Job;
};

/** @internal The Jobs of the queues Mailables name. */
export const mailJobs = (send: Send): AnyJob[] =>
	[...queuedMailables().values()].flatMap((byTag) => {
		const [first] = byTag.values();
		const queue = first && infoOf(first.prototype as object).options.queue;
		return queue ? [mailJob(queue, send)] : [];
	});

/**
 * Queues `mail` on its class's queue, sent by the Job with the queue
 * message's id as its idempotency key. Its fields are encoded now, so a bad
 * one fails here.
 */
export const queueMail = (
	mail: object,
	options: Recipients & DispatchOptions,
	send: Send,
): Effect.Effect<void, MailError | QueueError, any> =>
	Effect.gen(function* () {
		const tag = mailableTag(mail.constructor) ?? "this mail";
		const queue = infoOf(mail).options.queue;
		if (queue === undefined)
			return yield* new MailError({ message: `${tag} names no queue: give its class { queue }` });
		const Job = mailJob(queue, send) as unknown as {
			dispatch: (
				payload: object,
				options?: DispatchOptions,
			) => Effect.Effect<void, QueueError, any>;
		};
		const schema = codecOf(queue[INFRA].name, tag)!;
		const encoded = yield* Schema.encodeUnknownEffect(schema)(mail).pipe(
			Effect.mapError((cause) => new MailError({ message: `${tag} can't be queued`, cause })),
		);
		const { to, cc, bcc, ...dispatch } = options;
		const recipients = {
			to,
			...(cc === undefined ? {} : { cc }),
			...(bcc === undefined ? {} : { bcc }),
		};
		yield* Job.dispatch({ mailable: tag, mail: encoded, recipients }, dispatch);
	});
