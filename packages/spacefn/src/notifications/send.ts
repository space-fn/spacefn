import { Cause, Effect, Exit, Option, Schema } from "effect";

import * as Job from "../jobs/job.ts";
import type { DispatchOptions } from "../jobs/job.ts";
import { INFRA, type ResourceId } from "../resource.ts";
import type { QueueError, QueueResource } from "../services/queue.ts";
import * as Database from "./deliveries/database.ts";
import { sendMail } from "./deliveries/mail.ts";
import * as Webhook from "./deliveries/webhook.ts";
import {
	DELIVERIES,
	infoOf,
	queuedNotifications,
	type DeliveryName,
	type InstanceRecipient,
	type InstanceRequirements,
	type NotificationInfo,
	type NotificationQueue,
	type RowDb,
	type WebhookRequest,
} from "./notification.ts";
import { NotificationRecorder } from "./recorder.ts";

export class NotificationError extends Schema.TaggedError<NotificationError>()(
	"NotificationError",
	{
		notification: Schema.String,
		delivery: Schema.Literals(DELIVERIES),
		message: Schema.String,
		cause: Schema.optional(Schema.Defect()),
	},
) {}

/** Who a Notification is told to: the option of `Notification.send` and `Notification.queue`. */
export interface NotificationSendOptions<N> {
	readonly to: InstanceRecipient<N>;
}

/** One run of one Delivery: `n` told to `to`, keyed `id`. */
const deliver = (
	info: NotificationInfo,
	delivery: DeliveryName,
	id: string,
	n: object,
	to: object,
): Effect.Effect<void, unknown, any> =>
	Effect.suspend((): Effect.Effect<void, unknown, any> => {
		const format = info.formats[delivery];
		if (!format)
			return Effect.die(new Error(`Notification ${info.tag} has no ${delivery} Delivery`));
		switch (delivery) {
			case "mail": {
				const email = (to as { readonly email?: unknown }).email;
				if (typeof email !== "string")
					return Effect.die(
						new Error(
							`Notification ${info.tag}: its Recipient ${info.recipient.identifier} has no email field for the mail Delivery`,
						),
					);
				return sendMail(id, format(n, to) as object, email);
			}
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
	const schema = info.recipient.fields[info.recipient.primaryKey] as Schema.Codec<unknown, unknown>;
	return {
		encode: Schema.encodeUnknownEffect(schema),
		decode: Schema.decodeUnknownEffect(schema),
	};
};

/** The one Job per queue that delivers the Notifications naming it, made once. */
const jobs = new Map<string, Job.AnyJob>();

/**
 * The Job that delivers the Notifications naming `queue`, one run per
 * Delivery, each retried on its own. A Notification whose Recipient or
 * `Model.ref` row is gone by then is dropped.
 */
const notificationJob = (queue: QueueResource<string>): Job.AnyJob => {
	const name = queue[INFRA].name;
	const made = jobs.get(name);
	if (made) return made;
	const NotificationJob = Job.Class(`Notification:${name}`)(
		{
			id: Schema.String,
			notification: Schema.String,
			delivery: Schema.Literals(DELIVERIES),
			recipient: Schema.Unknown,
			data: Schema.Unknown,
		},
		{ queue },
		(payload) =>
			Effect.gen(function* () {
				const info = queuedNotifications().get(name)?.get(payload.notification);
				if (info === undefined)
					return yield* Effect.die(
						new Error(
							`Notification ${payload.notification} doesn't name the ${name} queue, or its module isn't loaded`,
						),
					);
				const key = yield* keyCodec(info).decode(payload.recipient);
				const to = yield* info.recipient.find(key);
				if (Option.isNone(to))
					return yield* Effect.logWarning(
						`Notification ${info.tag}: Recipient ${info.recipient.identifier} ${String(key)} is gone, dropped`,
					);
				const loaded = yield* info.load(payload.data);
				if (!loaded.found)
					return yield* Effect.logWarning(
						`Notification ${info.tag}: ${"missing" in loaded ? `${loaded.missing} is gone` : "its fields don't fit"}, dropped`,
					);
				yield* deliver(info, payload.delivery, payload.id, info.make(loaded.payload), to.value);
			}),
	) as unknown as Job.AnyJob;
	jobs.set(name, NotificationJob);
	return NotificationJob;
};

/** @internal The Jobs of the queues loaded Notifications name. */
export const queuedNotificationJobs = (): Job.AnyJob[] =>
	[...queuedNotifications().values()].flatMap((byTag) => {
		const [first] = byTag.values();
		return first?.queue ? [notificationJob(first.queue)] : [];
	});

/** The Deliveries `deliveries` picks, each checked against the ones the Notification formats. */
const deliveriesOf = (info: NotificationInfo, n: object, to: object) => {
	const picked = [...new Set(info.deliveries(n, to))];
	for (const delivery of picked)
		if (!info.formats[delivery])
			throw new Error(
				`Notification ${info.tag}: deliveries picked ${delivery}, which it doesn't format`,
			);
	return picked;
};

/**
 * Queues `n` to `to`: one run of its queue's Job per Delivery `deliveries`
 * picks now. Inside `Db.transaction` it is queued once the transaction
 * commits. A class without `{ queue }` is a type error.
 */
export const queue = <N extends NotificationQueue<string>>(
	n: N,
	options: NotificationSendOptions<N> & DispatchOptions,
): Effect.Effect<void, QueueError, ResourceId<`queue:${N["~spacefn/notificationQueue"]}`>> =>
	Effect.gen(function* () {
		const { to, ...dispatch } = options as { readonly to: object } & DispatchOptions;
		const info = infoOf(n);
		if (info.queue === undefined)
			return yield* Effect.die(
				new Error(`Notification ${info.tag} names no queue: give its class { queue }`),
			);
		const deliveries = deliveriesOf(info, n, to);
		(yield* NotificationRecorder)?.({ notification: n as never, to: to as never, deliveries });
		const NotificationJob = notificationJob(info.queue) as unknown as {
			dispatch: (payload: object, options?: DispatchOptions) => Effect.Effect<void, QueueError>;
		};
		const id = crypto.randomUUID();
		const recipient = yield* keyCodec(info).encode(
			(to as Record<string, unknown>)[info.recipient.primaryKey],
		);
		const data = yield* info.encode(n);
		for (const delivery of deliveries)
			yield* NotificationJob.dispatch(
				{ id, notification: info.tag, delivery, recipient, data },
				dispatch,
			);
	}).pipe(
		Effect.catchTag("SchemaError", (cause) => Effect.die(cause)),
		Effect.withSpan("Notification.queue"),
	) as never;

/**
 * Sends `n` to `to` now, through each Delivery `deliveries` picks, without a
 * queue. Each runs even when another fails; then it fails with the first
 * failure.
 */
export const send = <N extends object>(
	n: N,
	options: NotificationSendOptions<N>,
): Effect.Effect<void, NotificationError, InstanceRequirements<N> | RowDb<InstanceRecipient<N>>> =>
	Effect.gen(function* () {
		const to = options.to as object;
		const info = infoOf(n);
		const deliveries = deliveriesOf(info, n, to);
		(yield* NotificationRecorder)?.({ notification: n as never, to: to as never, deliveries });
		const id = crypto.randomUUID();
		const failures: NotificationError[] = [];
		for (const delivery of deliveries) {
			const exit = yield* Effect.exit(deliver(info, delivery, id, n, to));
			if (Exit.isFailure(exit))
				failures.push(
					new NotificationError({
						notification: info.tag,
						delivery,
						message: `Notification ${info.tag}: the ${delivery} Delivery failed`,
						cause: Cause.squash(exit.cause),
					}),
				);
		}
		if (failures.length > 0) return yield* Effect.fail(failures[0]!);
	}).pipe(Effect.withSpan("Notification.send")) as never;
