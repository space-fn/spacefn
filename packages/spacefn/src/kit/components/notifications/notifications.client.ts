import { bellLabel, unreadLabel } from "./notifications.ts";

/**
 * A Datastar page's notification centre: a click on one marks it read and
 * fires `notificationread`; `Mark all read` marks them all and fires
 * `notificationsread`. Both bubble from the item or the button. A Page keeps
 * what's read in its Model instead.
 */

const markRead = (item: Element) => {
	item.removeAttribute("data-unread");
	item.querySelector(".ui-notification-dot")?.remove();
};

const recount = (centre: Element) => {
	const unread = centre.querySelectorAll(".ui-notification[data-unread]").length;
	centre.setAttribute("data-unread", String(unread));
	const count = centre.querySelector<HTMLElement>(".ui-notifications-count");
	if (count) {
		count.textContent = unreadLabel(unread);
		count.hidden = unread === 0;
	}
	const trigger = centre.querySelector(".ui-notifications-trigger");
	const label = centre.querySelector(".ui-notifications-panel")?.getAttribute("aria-label");
	if (trigger && label) trigger.setAttribute("aria-label", bellLabel(label, unread));
	const all = centre.querySelector<HTMLButtonElement>(".ui-notifications-read-all");
	if (all) all.disabled = unread === 0;
};

export const onNotificationClick = (event: MouseEvent): void => {
	const target = event.target as Element | null;
	const centre = target?.closest?.(".ui-notifications");
	if (!target || !centre) return;
	const item = target.closest(".ui-notification[data-unread]");
	if (item) {
		markRead(item);
		recount(centre);
		item.dispatchEvent(
			new CustomEvent("notificationread", {
				bubbles: true,
				detail: { id: item.getAttribute("data-id") },
			}),
		);
		return;
	}
	const all = target.closest(".ui-notifications-read-all");
	if (!all) return;
	const items = [...centre.querySelectorAll(".ui-notification[data-unread]")];
	if (items.length === 0) return;
	for (const unread of items) markRead(unread);
	recount(centre);
	all.dispatchEvent(
		new CustomEvent("notificationsread", {
			bubbles: true,
			detail: { ids: items.map((unread) => unread.getAttribute("data-id")) },
		}),
	);
};
