import { type Child, el, iconNode, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";
import { avatarNode, type AvatarOptions } from "../avatar/avatar.ts";
import { relativeTimeNode } from "../relative-time/relative-time.ts";

export interface Notification {
	readonly id: string;
	readonly title: string;
	readonly body?: string;
	/** When it came: a `Date`, epoch milliseconds or an ISO string. */
	readonly at: Date | number | string;
	readonly read?: boolean;
	/** Who it's from; else `icon`, else a bell. */
	readonly avatar?: AvatarOptions;
	readonly icon?: string;
	/** Where it leads; a click marks it read on the way. */
	readonly href?: string;
}

export interface NotificationsOptions {
	/** The popover's id. */
	readonly id: string;
	readonly items: ReadonlyArray<Notification>;
	/** What times are counted from, now by default. */
	readonly now?: Date | number;
	readonly locale?: string;
	/** The panel's heading and the bell's name, `Notifications` by default. */
	readonly label?: string;
	/** Shown when there are none, `You're all caught up.` by default. */
	readonly empty?: string;
}

/** The parts a Page draws itself, so it can listen to them. */
export interface NotificationsParts {
	readonly item?: (n: Notification, node: Node) => Child;
	readonly readAll?: (node: Node) => Child;
}

/** The unread count as the badge shows it: `99+` past 99. */
export const unreadLabel = (count: number): string => (count > 99 ? "99+" : String(count));

/** The bell's accessible name, with the unread count. */
export const bellLabel = (label: string, count: number): string =>
	count === 0 ? label : kitText("notifications.unread", { label, count });

export const notificationNode = (n: Notification, o: NotificationsOptions): Node =>
	el(
		n.href === undefined ? "button" : "a",
		{
			class: "ui-notification",
			type: n.href === undefined ? "button" : undefined,
			href: n.href,
			"data-id": n.id,
			"data-unread": !n.read,
		},
		n.avatar
			? avatarNode({ size: "sm", ...n.avatar })
			: el("span", { class: "ui-notification-icon" }, iconNode(n.icon ?? "bell")),
		el(
			"span",
			{ class: "ui-notification-text" },
			el("span", { class: "ui-notification-title" }, n.title),
			n.body !== undefined && el("span", { class: "ui-notification-body" }, n.body),
			relativeTimeNode({
				date: n.at,
				...(o.now === undefined ? {} : { now: o.now }),
				...(o.locale === undefined ? {} : { locale: o.locale }),
			}),
		),
		!n.read &&
			el("span", {
				class: "ui-notification-dot",
				"aria-label": kitText("notifications.unreadOne"),
			}),
	);

export const notificationsReadAllNode = (unread: number): Node =>
	el(
		"button",
		{
			type: "button",
			class: "ui-button ui-notifications-read-all",
			"data-variant": "ghost",
			"data-size": "sm",
			disabled: unread === 0,
		},
		kitText("notifications.markAllRead"),
	);

/**
 * A bell with the unread count that opens a panel of notifications, newest
 * as given. A click on one marks it read; `Mark all read` marks the rest. A
 * Page hears them as `onRead` and `onReadAll`; on a Datastar page the Kit's
 * script marks them and fires `notificationread` (`detail.id`) and
 * `notificationsread` (`detail.ids`).
 */
export const notificationsNode = (
	o: NotificationsOptions,
	parts: NotificationsParts = {},
): Node => {
	const label = o.label ?? kitText("notifications.label");
	const unread = o.items.filter((n) => !n.read).length;
	const readAll = notificationsReadAllNode(unread);
	return el(
		"div",
		{ class: "ui-notifications", "data-unread": unread },
		el(
			"button",
			{
				type: "button",
				class: "ui-button ui-notifications-trigger",
				"data-variant": "ghost",
				"data-size": "icon",
				popovertarget: o.id,
				"aria-label": bellLabel(label, unread),
			},
			iconNode("bell"),
			el("span", { class: "ui-notifications-count", hidden: unread === 0 }, unreadLabel(unread)),
		),
		el(
			"div",
			{
				class: "ui-popover ui-notifications-panel",
				id: o.id,
				popover: "auto",
				"aria-label": label,
			},
			el(
				"div",
				{ class: "ui-notifications-header" },
				el("h2", { class: "ui-notifications-title" }, label),
				parts.readAll ? parts.readAll(readAll) : readAll,
			),
			o.items.length === 0
				? el("p", { class: "ui-notifications-empty" }, o.empty ?? kitText("notifications.empty"))
				: el(
						"ul",
						{ class: "ui-notifications-list" },
						o.items.map((n) => {
							const node = notificationNode(n, o);
							return el("li", {}, parts.item ? parts.item(n, node) : node);
						}),
					),
		),
	);
};
