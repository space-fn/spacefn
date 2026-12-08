import { Context, Effect, Layer } from "effect";

import type { AnyNotification, DeliveryName, RecipientOf } from "./notification.ts";

/** One Notification `Notify.memory` kept instead of sending it. */
export interface SentNotification<N extends AnyNotification = AnyNotification> {
	readonly notification: InstanceType<N>;
	readonly to: RecipientOf<N>;
	/** The Deliveries `via` picked for it. */
	readonly via: ReadonlyArray<DeliveryName>;
}

export interface NotifyOutboxShape {
	/** Every Notification sent so far, oldest first. */
	readonly sent: Effect.Effect<ReadonlyArray<SentNotification>>;
	/** The `Notification` class's sent so far, oldest first, typed by it. */
	readonly of: <N extends AnyNotification>(
		notification: N,
	) => Effect.Effect<ReadonlyArray<SentNotification<N>>>;
}

/** What `Notify.memory` recorded, for assertions in tests. */
export class NotifyOutbox extends Context.Service<NotifyOutbox, NotifyOutboxShape>()(
	"spacefn/NotifyOutbox",
) {}

/** @internal Where `Notify.send` and `Notify.sendNow` record instead of delivering. */
export const NotifyRecorder = Context.Reference<((sent: SentNotification) => void) | undefined>(
	"spacefn/NotifyRecorder",
	{ defaultValue: () => undefined },
);

/**
 * Records each Notification sent, in {@link NotifyOutbox}, instead of queueing
 * or delivering it. `via` still picks its Deliveries.
 *
 * ```ts
 * const [paid] = yield* (yield* NotifyOutbox).of(InvoicePaid);
 * expect(paid.via).toEqual(["mail", "database"]);
 * ```
 */
export const memory: Layer.Layer<NotifyOutbox> = Layer.effectContext(
	Effect.sync(() => {
		const sent: SentNotification[] = [];
		return Context.make(NotifyRecorder, (one) => void sent.push(one)).pipe(
			Context.add(NotifyOutbox, {
				sent: Effect.sync(() => [...sent]),
				of: (notification) =>
					Effect.sync(
						() => sent.filter((one) => one.notification instanceof notification) as never,
					),
			}),
		);
	}),
) as never;
