import { Cause, Effect, Exit, Option, Schema } from "effect";

import * as Job from "../jobs/job.ts";
import type { JobClass, JobOptions } from "../jobs/job.ts";
import { INFRA } from "../resource.ts";
import type { QueueError } from "../services/queue.ts";
import * as Database from "./deliveries/database.ts";
import { sendMail } from "./deliveries/mail.ts";
import * as Webhook from "./deliveries/webhook.ts";
import { NotifyRecorder } from "./memory.ts";
import {
	DELIVERIES,
	infoOf,
	notificationInfo,
	type AnyNotification,
	type DeliveryName,
	type NotificationInfo,
	type NotificationRequirements,
	type RecipientOf,
	type RowDb,
	type WebhookRequest,
} from "./notification.ts";

export class NotifyError extends Schema.TaggedError<NotifyError>()("NotifyError", {
	notification: Schema.String,
	delivery: Schema.Literals(DELIVERIES),
	message: Schema.String,
	cause: Schema.optional(Schema.Defect()),
}) {}

/** The Job each Notification class is sent through, from its `Notify.job`. */
const jobs = new Map<string, Job.AnyJob>();

/** One run of one Delivery: `n` told to `to`, keyed `id`. */
const deliver = (
	info: NotificationInfo,
	delivery: DeliveryName,
	id: string,
	n: object,
	to: object,
): Effect.Effect<void, unknown, any> =>
	Effect.suspend((): Effect.Effect<void, unknown, any> => {
		const format = info.deliveries[delivery];
		if (!format)
			return Effect.die(new Error(`Notification ${info.tag} has no ${delivery} Delivery`));
		switch (delivery) {
			case "mail":
				return sendMail(id, format(n, to) as object);
			case "database":
				return Database.store(to, id, info.tag, format(n, to) as Database.StoredNotification);
			case "webhook":
				return Webhook.post(id, format(n, to) as WebhookRequest);
		}
	}).pipe(
		Effect.withSpan(`Notification ${info.tag} ${delivery}`, {
			attributes: { "notification.name": info.tag, "notification.delivery": delivery },
		}),
	);

const keyCodec = (info: NotificationInfo) => {
	const schema = info.for.fields[info.for.primaryKey] as Schema.Codec<unknown, unknown>;
	return {
		encode: Schema.encodeUnknownEffect(schema),
		decode: Schema.decodeUnknownEffect(schema),
	};
};

export interface NotifyJobOptions<
	Name extends string,
	N extends readonly AnyNotification[],
> extends JobOptions<Name> {
	/** The Notifications sent through this Job. Each is in one `Notify.job`. */
	readonly notifications: N;
}

/**
 * The Job that sends `notifications`, one run per Delivery, each retried on
 * its own. List it in the `jobs` of the App that runs its queue.
 *
 * ```ts
 * export const Notifications = Notify.job({ queue: Emails, notifications: [InvoicePaid] });
 * ```
 *
 * A Notification whose Recipient or `Model.ref` row is gone by then is dropped.
 */
export const job = <const Name extends string, const N extends readonly AnyNotification[]>(
	options: NotifyJobOptions<Name, N>,
): JobClass<never, Job.PayloadFields, Name, NotificationRequirements<N[number]>> => {
	const { notifications, ...jobOptions } = options;
	const byTag = new Map(notifications.map((n) => [n.tag, notificationInfo(n)]));
	const tags = [...byTag.keys()];
	if (tags.length === 0) throw new Error("Notify.job: list at least one Notification");
	const NotifyJob = Job.Class(`Notify.${jobOptions.queue[INFRA].name}`)(
		{
			id: Schema.String,
			notification: Schema.Literals(tags),
			delivery: Schema.Literals(DELIVERIES),
			recipient: Schema.Unknown,
			data: Schema.Unknown,
		},
		jobOptions,
		(payload) =>
			Effect.gen(function* () {
				const info = byTag.get(payload.notification)!;
				const key = yield* keyCodec(info).decode(payload.recipient);
				const to = yield* info.for.find(key);
				if (Option.isNone(to))
					return yield* Effect.logWarning(
						`Notification ${info.tag}: Recipient ${info.for.identifier} ${String(key)} is gone, dropped`,
					);
				const loaded = yield* info.load(payload.data);
				if (!loaded.found)
					return yield* Effect.logWarning(
						`Notification ${info.tag}: ${"missing" in loaded ? `${loaded.missing} is gone` : "its fields don't fit"}, dropped`,
					);
				yield* deliver(info, payload.delivery, payload.id, info.make(loaded.payload), to.value);
			}),
	);
	for (const notification of notifications) {
		// The same Job made again (a module reloaded in dev) takes its place.
		const taken = jobs.get(notification.tag);
		if (taken && taken.tag !== NotifyJob.tag)
			throw new Error(`Notification ${notification.tag} is in two Notify.jobs: list it in one`);
		jobs.set(notification.tag, NotifyJob as Job.AnyJob);
	}
	return NotifyJob as never;
};

const notifyJob = (info: NotificationInfo): Job.AnyJob => {
	const found = jobs.get(info.tag);
	if (!found)
		throw new Error(
			`Notification ${info.tag} is in no Notify.job: list it in one, in a module the App imports`,
		);
	return found;
};

/** The Deliveries `via` picks, each checked against the ones the Notification formats. */
const deliveriesOf = (info: NotificationInfo, n: object, to: object) => {
	const picked = [...new Set(info.via(n, to))];
	for (const delivery of picked)
		if (!info.deliveries[delivery])
			throw new Error(`Notification ${info.tag}: via picked ${delivery}, which it doesn't format`);
	return picked;
};

/**
 * Sends `n` to `to`: one queued run of its Notify.job per Delivery `via`
 * picks now. Inside `Db.transaction` it is queued once the transaction
 * commits. The queue is the App's to list in its `uses`.
 */
export const send = <N extends AnyNotification>(
	to: RecipientOf<N>,
	n: InstanceType<N>,
): Effect.Effect<void, QueueError> =>
	Effect.gen(function* () {
		const info = infoOf(n);
		const deliveries = deliveriesOf(info, n, to);
		const record = yield* NotifyRecorder;
		if (record) return record({ notification: n, to, via: deliveries });
		const NotifyJob = notifyJob(info);
		const id = crypto.randomUUID();
		const keys = keyCodec(info);
		const recipient = yield* keys.encode((to as Record<string, unknown>)[info.for.primaryKey]);
		const data = yield* info.encode(n);
		for (const delivery of deliveries)
			yield* NotifyJob.dispatch({ id, notification: info.tag, delivery, recipient, data });
	}).pipe(
		Effect.catchTag("SchemaError", (cause) => Effect.die(cause)),
		Effect.withSpan("notify.send"),
	) as never;

/**
 * Sends `n` to `to` now, through each Delivery `via` picks, without a queue.
 * Each runs even when another fails; then it fails with the first failure.
 */
export const sendNow = <N extends AnyNotification>(
	to: RecipientOf<N>,
	n: InstanceType<N>,
): Effect.Effect<void, NotifyError, NotificationRequirements<N> | RowDb<RecipientOf<N>>> =>
	Effect.gen(function* () {
		const info = infoOf(n);
		const deliveries = deliveriesOf(info, n, to);
		const record = yield* NotifyRecorder;
		if (record) return record({ notification: n, to, via: deliveries });
		const id = crypto.randomUUID();
		const failures: NotifyError[] = [];
		for (const delivery of deliveries) {
			const exit = yield* Effect.exit(deliver(info, delivery, id, n, to));
			if (Exit.isFailure(exit))
				failures.push(
					new NotifyError({
						notification: info.tag,
						delivery,
						message: `Notification ${info.tag}: the ${delivery} Delivery failed`,
						cause: Cause.squash(exit.cause),
					}),
				);
		}
		if (failures.length > 0) return yield* Effect.fail(failures[0]!);
	}).pipe(Effect.withSpan("notify.sendNow")) as never;
