import { type Config, type Effect, Predicate, type Redacted } from "effect";

import type { RefModel } from "../db/model/ref.ts";
import {
	payloadCodec,
	type Payload,
	type PayloadFields,
	type PayloadRequirements,
} from "../jobs/job.ts";
import { INFRA } from "../resource.ts";
import type { Mail } from "../services/mail/index.ts";
import type { QueueResource } from "../services/queue.ts";

/** One way a Notification reaches its Recipient, each run and retried on its own. */
export type DeliveryName = "mail" | "database" | "webhook";

export const DELIVERIES: readonly DeliveryName[] = ["mail", "database", "webhook"];

/** A Model whose rows can be told things: `User`, `Team`. */
export interface RecipientModel extends RefModel {
	readonly identifier: string;
	readonly db: object;
}

/** What the `database` Delivery stores: the Kit bell's item, without its id and time. */
export interface StoredData {
	readonly title: string;
	readonly body?: string | undefined;
	readonly href?: string | undefined;
	readonly icon?: string | undefined;
}

/** A value, possibly secret, or a Config that reads it: `Config.Redacted("SLACK_WEBHOOK_URL")`. */
export type Secret =
	| string
	| Redacted.Redacted<string>
	| Config.Config<string>
	| Config.Config<Redacted.Redacted<string>>;

/** What the `webhook` Delivery posts: JSON `body` to `url`. */
export interface WebhookRequest {
	readonly url: Secret;
	readonly body: unknown;
	readonly headers?: Readonly<Record<string, Secret>> | undefined;
}

/** How each Delivery formats a Notification `N` for its Recipient `T`. */
export interface Formats<N, T> {
	/**
	 * A Mailable to send, such as `new InvoicePaidMail({ invoice: n.invoice })`.
	 * It goes to the Recipient's `email`.
	 */
	readonly mail?: (n: N, to: T) => object;
	/** The row the bell shows: `{ title, body?, href?, icon? }`. */
	readonly database?: (n: N, to: T) => StoredData;
	/** A JSON POST: `{ url, body, headers? }`. Slack is a `webhook` with a body. */
	readonly webhook?: (n: N, to: T) => WebhookRequest;
}

export interface NotificationOptions<
	M extends RecipientModel,
	N,
	D extends DeliveryName,
	Name extends string = never,
> extends Formats<N, InstanceType<M>> {
	/** The Model the Notification is told to: `User`. It types `to` everywhere. */
	readonly recipient: M;
	/**
	 * The Deliveries this send goes through, asked at send time, so a user's
	 * preferences are a condition here. Default: every Delivery it formats.
	 */
	readonly deliveries?: (n: N, to: InstanceType<M>) => ReadonlyArray<D>;
	/** The queue `Notification.queue` sends it from. Without one, `Notification.queue` is a type error. */
	readonly queue?: QueueResource<Name>;
}

/** @internal What spacefn keeps of a Notification class. */
export interface NotificationInfo {
	readonly tag: string;
	readonly recipient: RecipientModel;
	readonly formats: Formats<any, any>;
	readonly deliveries: (n: any, to: any) => ReadonlyArray<DeliveryName>;
	readonly queue: QueueResource<string> | undefined;
	readonly encode: ReturnType<typeof payloadCodec>["encode"];
	readonly load: ReturnType<typeof payloadCodec>["load"];
	readonly make: (payload: unknown) => object;
}

export const NotificationTypeId = "~spacefn/Notification";

/** A row's database service, from the R of its `delete()`. */
export type RowDb<T> = T extends { delete(): Effect.Effect<any, any, infer R> } ? R : never;

/** The queue a Notification's class names: a phantom on its instances, so `Notification.queue` takes only those. */
export interface NotificationQueue<Name extends string> {
	readonly "~spacefn/notificationQueue": Name;
}

/** What an instance carries of its class, for the types of `send` and `queue`. */
export interface NotificationOf<T, R> {
	readonly "~spacefn/notification"?: { readonly recipient: T; readonly requires: (_: never) => R };
}

/** A Notification class's instance: its payload, its Recipient and needs, and its queue. */
export type NotificationInstance<
	F extends PayloadFields,
	M extends RecipientModel,
	R,
	Name extends string,
> = Payload<F> &
	NotificationOf<InstanceType<M>, R> &
	([Name] extends [never] ? {} : NotificationQueue<Name>);

/** The Recipient row a Notification instance is told to. */
export type InstanceRecipient<N> =
	N extends NotificationOf<infer T, any> ? (unknown extends T ? never : T) : never;

/** What sending a Notification instance needs. */
export type InstanceRequirements<N> =
	N extends NotificationOf<any, infer R> ? (unknown extends R ? never : R) : never;

/** A Notification class, from `Notification.Class`. */
export interface NotificationClass<
	Self,
	F extends PayloadFields,
	M extends RecipientModel,
	R,
	Name extends string = never,
> {
	new (payload: Payload<F>): NotificationInstance<F, M, R, Name>;
	readonly [NotificationTypeId]: NotificationInfo;
	readonly tag: string;
	/** The Recipient's Model. */
	readonly recipient: M;
	readonly "~spacefn/self"?: Self;
	/** What sending it needs: its rows' and Recipient's databases, Mail for `mail`, an HttpClient for `webhook`. */
	readonly "~spacefn/requires"?: (_: never) => R;
}

export type AnyNotification = NotificationClass<any, any, RecipientModel, any, any>;

/** The Recipient row a Notification class is for. */
export type RecipientOf<N> =
	N extends NotificationClass<any, any, infer M, any, any> ? InstanceType<M> : never;

/** What delivering a Notification class needs. */
export type NotificationRequirements<N> =
	N extends NotificationClass<any, any, any, infer R, any> ? R : never;

type DeliveryRequirements<O> =
	| (O extends { readonly mail: unknown } ? Mail : never)
	| (O extends { readonly webhook: unknown } ? HttpClientService : never);

/** The HttpClient service the `webhook` Delivery posts through. */
type HttpClientService = import("effect/http").HttpClient.HttpClient;

export const isNotification = (value: unknown): value is AnyNotification =>
	Predicate.hasProperty(value, NotificationTypeId);

export const notificationInfo = (notification: AnyNotification): NotificationInfo =>
	notification[NotificationTypeId];

/** The info of a Notification instance's class. */
export const infoOf = (n: object): NotificationInfo => {
	const ctor = n.constructor as unknown;
	if (!isNotification(ctor)) throw new Error("That is not a Notification");
	return notificationInfo(ctor);
};

/** The Notification classes that name each queue, by queue name, then by tag: what its Job reads. */
const queued = new Map<string, Map<string, NotificationInfo>>();

/** @internal The queues Notifications name, each with its classes by tag. */
export const queuedNotifications = (): ReadonlyMap<string, ReadonlyMap<string, NotificationInfo>> =>
	queued;

/**
 * Declares a Notification: something a Recipient is told, through one or
 * more Deliveries. Its fields are Schemas and `Model.ref(...)`s, as a Job's are.
 *
 * ```ts
 * export class InvoicePaid extends Notification.Class<InvoicePaid>("InvoicePaid")(
 *   { invoice: Model.ref(Invoice) },
 *   {
 *     recipient: User,
 *     queue: Emails,
 *     deliveries: (n, to) => (to.wantsMail ? ["mail", "database"] : ["database"]),
 *     mail: (n) => new InvoicePaidMail({ invoice: n.invoice }),
 *     database: (n) => ({ title: `Invoice ${n.invoice.number} paid`, href: `/invoices/${n.invoice.id}` }),
 *   },
 * ) {}
 *
 * yield* Notification.queue(new InvoicePaid({ invoice }), { to: user });
 * ```
 */
export const Class =
	<Self = never>(tag: string) =>
	<
		const F extends PayloadFields,
		M extends RecipientModel,
		const O extends Formats<Payload<F>, InstanceType<M>>,
		const Name extends string = never,
	>(
		fields: F,
		options: O & {
			readonly recipient: M;
			readonly deliveries?: (
				n: Payload<F>,
				to: InstanceType<M>,
			) => ReadonlyArray<keyof O & DeliveryName>;
			readonly queue?: QueueResource<Name>;
		},
	): NotificationClass<
		Self,
		F,
		M,
		PayloadRequirements<F> | RowDb<InstanceType<M>> | DeliveryRequirements<O>,
		Name
	> => {
		const formatted = DELIVERIES.filter((name) => options[name] !== undefined);
		if (formatted.length === 0)
			throw new Error(`Notification ${tag}: give it at least one of mail, database or webhook`);
		const { encode, load } = payloadCodec(fields);
		const info: NotificationInfo = {
			tag,
			recipient: options.recipient,
			formats: Object.fromEntries(formatted.map((name) => [name, options[name]])),
			deliveries:
				(options.deliveries as NotificationInfo["deliveries"] | undefined) ?? (() => formatted),
			queue: options.queue as QueueResource<string> | undefined,
			encode,
			load,
			make: (payload) => new Notification(payload as object),
		};
		if (options.queue) {
			const name = options.queue[INFRA].name;
			const byTag = queued.get(name) ?? new Map<string, NotificationInfo>();
			// The same class made again (a module reloaded in dev) takes its place.
			byTag.set(tag, info);
			queued.set(name, byTag);
		}
		class Notification {
			static readonly [NotificationTypeId] = info;
			static readonly tag = tag;
			static readonly recipient = options.recipient;
			constructor(payload: object) {
				Object.assign(this, payload);
			}
		}
		Object.defineProperty(Notification, "name", { value: tag });
		return Notification as never;
	};
