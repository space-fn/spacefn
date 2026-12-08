import { type Config, type Effect, Predicate, type Redacted } from "effect";

import type { RefModel } from "../db/model/ref.ts";
import {
	payloadCodec,
	type Payload,
	type PayloadFields,
	type PayloadRequirements,
} from "../jobs/job.ts";
import type { Mail } from "../services/mail/index.ts";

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
export interface Deliveries<N, T> {
	/** A Mailable to send, such as `new InvoicePaidMail({ to: to.email, invoice: n.invoice })`. */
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
> extends Deliveries<N, InstanceType<M>> {
	/** The Model the Notification is told to: `User`. It types `to` everywhere. */
	readonly for: M;
	/**
	 * The Deliveries this send goes through, asked at send time, so a user's
	 * preferences are a condition here. Default: every Delivery it formats.
	 */
	readonly via?: (n: N, to: InstanceType<M>) => ReadonlyArray<D>;
}

/** @internal What spacefn keeps of a Notification class. */
export interface NotificationInfo {
	readonly tag: string;
	readonly for: RecipientModel;
	readonly deliveries: Deliveries<any, any>;
	readonly via: (n: any, to: any) => ReadonlyArray<DeliveryName>;
	readonly encode: ReturnType<typeof payloadCodec>["encode"];
	readonly load: ReturnType<typeof payloadCodec>["load"];
	readonly make: (payload: unknown) => object;
}

export const NotificationTypeId = "~spacefn/Notification";

/** A row's database service, from the R of its `delete()`. */
export type RowDb<T> = T extends { delete(): Effect.Effect<any, any, infer R> } ? R : never;

/** A Notification class, from `Notification.Class`. */
export interface NotificationClass<Self, F extends PayloadFields, M extends RecipientModel, R> {
	new (payload: Payload<F>): Payload<F>;
	readonly [NotificationTypeId]: NotificationInfo;
	readonly tag: string;
	/** The Recipient's Model. */
	readonly for: M;
	readonly "~spacefn/self"?: Self;
	/** What sending it needs: its rows' and Recipient's databases, Mail for `mail`, an HttpClient for `webhook`. */
	readonly "~spacefn/requires"?: (_: never) => R;
}

export type AnyNotification = NotificationClass<any, any, RecipientModel, any>;

/** The Recipient row a Notification class is for. */
export type RecipientOf<N> =
	N extends NotificationClass<any, any, infer M, any> ? InstanceType<M> : never;

/** What delivering a Notification class needs. */
export type NotificationRequirements<N> =
	N extends NotificationClass<any, any, any, infer R> ? R : never;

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
	if (!isNotification(ctor)) throw new Error("Notify: that is not a Notification");
	return notificationInfo(ctor);
};

/**
 * Declares a Notification: something a Recipient is told, through one or
 * more Deliveries. Its fields are Schemas and `Model.ref(...)`s, as a Job's are.
 *
 * ```ts
 * export class InvoicePaid extends Notification.Class<InvoicePaid>("InvoicePaid")(
 *   { invoice: Model.ref(Invoice) },
 *   {
 *     for: User,
 *     via: (n, to) => (to.wantsMail ? ["mail", "database"] : ["database"]),
 *     mail: (n, to) => new InvoicePaidMail({ to: to.email, invoice: n.invoice }),
 *     database: (n) => ({ title: `Invoice ${n.invoice.number} paid`, href: `/invoices/${n.invoice.id}` }),
 *   },
 * ) {}
 *
 * yield* Notify.send(user, new InvoicePaid({ invoice }));
 * ```
 */
export const Class =
	<Self = never>(tag: string) =>
	<
		const F extends PayloadFields,
		M extends RecipientModel,
		const O extends Deliveries<Payload<F>, InstanceType<M>>,
	>(
		fields: F,
		options: O & {
			readonly for: M;
			readonly via?: (n: Payload<F>, to: InstanceType<M>) => ReadonlyArray<keyof O & DeliveryName>;
		},
	): NotificationClass<
		Self,
		F,
		M,
		PayloadRequirements<F> | RowDb<InstanceType<M>> | DeliveryRequirements<O>
	> => {
		const formatted = DELIVERIES.filter((name) => options[name] !== undefined);
		if (formatted.length === 0)
			throw new Error(`Notification ${tag}: give it at least one of mail, database or webhook`);
		const { encode, load } = payloadCodec(fields);
		const info: NotificationInfo = {
			tag,
			for: options.for,
			deliveries: Object.fromEntries(formatted.map((name) => [name, options[name]])),
			via: (options.via as NotificationInfo["via"] | undefined) ?? (() => formatted),
			encode,
			load,
			make: (payload) => new Notification(payload as object),
		};
		class Notification {
			static readonly [NotificationTypeId] = info;
			static readonly tag = tag;
			static readonly for = options.for;
			constructor(payload: object) {
				Object.assign(this, payload);
			}
		}
		Object.defineProperty(Notification, "name", { value: tag });
		return Notification as never;
	};
