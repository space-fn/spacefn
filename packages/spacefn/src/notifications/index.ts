import { list, markAllRead, markRead, prune, unread } from "./deliveries/database.ts";
import { memory } from "./memory.ts";
import { Class } from "./notification.ts";
import { job, send, sendNow } from "./notify.ts";
import { topic } from "./topic.ts";

/** `Notification.Class`: declares something a Recipient is told. */
export const Notification = { Class } as const;

/**
 * Sends Notifications: queued through `Notify.job` by default, or now.
 * `Notify.memory` records them in `NotifyOutbox` instead, for tests.
 */
export const Notify = { job, send, sendNow, memory } as const;

/** A Recipient's stored notifications, from the `database` Delivery, and its live topic. */
export const Notifications = { topic, unread, list, markRead, markAllRead, prune } as const;

export { NotifyOutbox, type NotifyOutboxShape, type SentNotification } from "./memory.ts";
export { NotifyError, type NotifyJobOptions } from "./notify.ts";
export type {
	AnyNotification,
	DeliveryName,
	NotificationClass,
	RecipientModel,
	RecipientOf,
	StoredData,
	WebhookRequest,
} from "./notification.ts";
export type { ListOptions, PruneOptions, StoredNotification } from "./deliveries/database.ts";
