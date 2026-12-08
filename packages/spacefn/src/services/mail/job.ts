import { Effect, Schema } from "effect";

import {
	Class,
	type DispatchOptions,
	type JobClass,
	type JobOptions,
	type JobRun,
} from "../../jobs/job.ts";
import { INFRA, type ResourceId } from "../../resource.ts";
import type { QueueError } from "../queue.ts";
import { MailError } from "./message.ts";
import { type AnyMailableClass, mailableTag, type NeedsOf } from "./render.ts";

export interface MailJobOptions<
	Name extends string,
	M extends readonly AnyMailableClass[],
> extends JobOptions<Name> {
	/** The Mailables it sends. Queueing any other is a type error. */
	readonly mailables: M;
}

const fields = { mailable: Schema.String, mail: Schema.Unknown };

/** A Mailable `M` lists, as `Mail.job` takes it. */
type MailOf<M extends readonly AnyMailableClass[]> = M[number]["Type"];

/**
 * The Job from `Mail.job`: list it in the `jobs` of the entry.ts of the App
 * that runs its queue, and queue a Mailable with `send`.
 */
export interface MailJob<
	Name extends string,
	M extends readonly AnyMailableClass[],
	S,
> extends JobClass<never, typeof fields, Name, S | NeedsOf<MailOf<M>>> {
	/**
	 * Queues `mail`, sent by the Job with the queue message's id as its
	 * idempotency key. Its fields are encoded now, so a bad one fails here.
	 */
	send(
		mail: MailOf<M>,
		options?: DispatchOptions,
	): Effect.Effect<void, MailError | QueueError, ResourceId<`queue:${Name}`>>;
}

/**
 * A Job that sends the `mailables` it lists, from its queue. `send` comes
 * from the caller, so `mail/index.ts` and this file don't import each other.
 */
export const mailJob = <const Name extends string, const M extends readonly AnyMailableClass[], S>(
	options: MailJobOptions<Name, M>,
	send: (mail: object, run: JobRun) => Effect.Effect<void, MailError, S>,
): MailJob<Name, M, S> => {
	// Each Mailable as JSON, so a Date or a bigint field survives the queue.
	const byTag = new Map<string, Schema.Codec<object, unknown>>();
	for (const mailable of options.mailables) {
		const tag = mailableTag(mailable);
		if (tag === undefined) throw new Error("Mail.job: each of mailables must be a Mailable class");
		if (byTag.has(tag)) throw new Error(`Mail.job: two of mailables are named ${tag}`);
		byTag.set(tag, Schema.toCodecJson(mailable) as unknown as Schema.Codec<object, unknown>);
	}
	const { mailables: _, ...jobOptions } = options;
	const Job = Class(`SendMail:${options.queue[INFRA].name}`)(
		fields,
		jobOptions,
		({ mailable, mail }, run) =>
			Effect.gen(function* () {
				const schema = byTag.get(mailable);
				if (schema === undefined)
					return yield* new MailError({ message: `Mail.job doesn't send ${mailable}` });
				const decoded = yield* Schema.decodeUnknownEffect(schema)(mail).pipe(
					Effect.mapError(
						(cause) => new MailError({ message: `${mailable} can't be read back`, cause }),
					),
				);
				yield* send(decoded, run);
			}),
	);
	return Object.assign(Job, {
		send: (mail: object, dispatch?: DispatchOptions) =>
			Effect.gen(function* () {
				const tag = mailableTag(mail.constructor);
				const schema = tag === undefined ? undefined : byTag.get(tag);
				if (tag === undefined || schema === undefined)
					return yield* new MailError({
						message: `Mail.job doesn't send ${tag ?? "this mail"}: add it to mailables`,
					});
				const encoded = yield* Schema.encodeUnknownEffect(schema)(mail).pipe(
					Effect.mapError((cause) => new MailError({ message: `${tag} can't be queued`, cause })),
				);
				yield* Job.dispatch({ mailable: tag, mail: encoded }, dispatch);
			}),
	}) as unknown as MailJob<Name, M, S>;
};
