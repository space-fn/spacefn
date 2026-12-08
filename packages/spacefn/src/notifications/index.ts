import { markAllRead, markRead, prune, unread } from "./deliveries/database.ts";
import { Class } from "./notification.ts";
import { job, send, sendNow } from "./notify.ts";
import { topic } from "./topic.ts";

/** `Notification.Class`: declares something a Recipient is told. */
export const Notification = { Class } as const;

/** Sends Notifications: queued through `Notify.job` by default, or now. */
export const Notify = { job, send, sendNow } as const;

/** A Recipient's stored notifications, from the `database` Delivery, and its live topic. */
export const Notifications = { topic, unread, markRead, markAllRead, prune } as const;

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
export type { PruneOptions, StoredNotification } from "./deliveries/database.ts";
