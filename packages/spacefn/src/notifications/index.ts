import { list, markAllRead, markRead, prune, unread } from "./deliveries/database.ts";
import { Class } from "./notification.ts";
import { queue, send } from "./send.ts";
import { topic } from "./topic.ts";

/**
 * Notifications: `Class` declares one; `send` tells a Recipient now and
 * `queue` later; the rest read and keep a Recipient's stored ones, from the
 * `database` Delivery, and `topic` is where they change live.
 */
export const Notification = {
	Class,
	send,
	queue,
	unread,
	list,
	markRead,
	markAllRead,
	prune,
	topic,
} as const;

export { NotificationError, type NotificationSendOptions } from "./send.ts";
export type { SentNotification } from "./recorder.ts";
export type {
	AnyNotification,
	DeliveryName,
	NotificationClass,
	NotificationQueue,
	RecipientModel,
	RecipientOf,
	StoredData,
	WebhookRequest,
} from "./notification.ts";
export type { ListOptions, PruneOptions, StoredNotification } from "./deliveries/database.ts";
