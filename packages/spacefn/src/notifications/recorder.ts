import { Context } from "effect";

import type { AnyNotification, DeliveryName, RecipientOf } from "./notification.ts";

/** One Notification sent or queued, as a test App records it. */
export interface SentNotification<N extends AnyNotification = AnyNotification> {
	readonly notification: InstanceType<N>;
	readonly to: RecipientOf<N>;
	/** The Deliveries `deliveries` picked for it. */
	readonly deliveries: ReadonlyArray<DeliveryName>;
}

/** @internal Told of each Notification `send` and `queue` take, before they deliver or queue it. */
export const NotificationRecorder = Context.Reference<
	((sent: SentNotification) => void) | undefined
>("spacefn/NotificationRecorder", { defaultValue: () => undefined });
