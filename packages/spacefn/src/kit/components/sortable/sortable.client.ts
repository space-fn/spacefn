/**
 * Moving the items of a sortable list or the cards of a kanban board, by
 * pointer and by keyboard. Both draw `[data-sortable]` around one or more
 * `.ui-sortable-list`s of `.ui-sortable-item`s, so one set of handlers serves
 * both.
 *
 * The item moves in the page as it's dragged. On a Page (`data-controlled`)
 * it goes back where it was once dropped, as the Page draws the new order from
 * its Model; elsewhere it stays where it was dropped.
 */

import { inlineKey } from "../../core/keys.client.ts";
import { cardCount } from "./kanban.ts";

interface Place {
	readonly list: HTMLElement;
	readonly index: number;
}

interface Move {
	readonly root: HTMLElement;
	readonly item: HTMLElement;
	readonly origin: Place;
	/** What followed the item before it moved, to put it back before. */
	readonly next: ChildNode | null;
}

/** How far, in pixels, the pointer goes before a press becomes a drag. */
const THRESHOLD = 4;

/** The item picked up with the keyboard, if any. */
let grabbed: Move | undefined;
/** Set while the script itself moves the focused item, which blurs it. */
let shifting = false;

const rootOf = (node: Element) => node.closest<HTMLElement>("[data-sortable]");
const isBoard = (root: HTMLElement) => root.dataset.sortable === "board";

const listsOf = (root: HTMLElement) =>
	[...root.querySelectorAll<HTMLElement>(".ui-sortable-list")].filter(
		(list) => rootOf(list) === root,
	);

const itemsOf = (list: HTMLElement) =>
	[...list.children].filter((child): child is HTMLElement =>
		child.classList.contains("ui-sortable-item"),
	);

const placeOf = (item: HTMLElement): Place => {
	const list = item.parentElement!;
	return { list, index: itemsOf(list).indexOf(item) };
};

const columnOf = (list: HTMLElement) => list.closest<HTMLElement>(".ui-kanban-column");

const labelOf = (item: HTMLElement) =>
	item.dataset.label ||
	item.querySelector(".ui-sortable-content")?.textContent?.trim() ||
	item.dataset.id ||
	"Item";

/** Where an item is, in words: `position 2 of 4`, or `in Done, position 2 of 4` on a board. */
const whereIs = (root: HTMLElement, { list, index }: Place) => {
	const position = `position ${index + 1} of ${itemsOf(list).length}`;
	return isBoard(root) ? `in ${list.getAttribute("aria-label") ?? ""}, ${position}` : position;
};

const announce = (root: HTMLElement, text: string) => {
	const status = root.querySelector(".ui-sortable-status");
	if (status) status.textContent = text;
};

/** The element that takes focus for an item: its grip, or the item itself. */
const focusable = (item: HTMLElement) =>
	item.querySelector<HTMLElement>(":scope > .ui-sortable-handle") ?? item;

/** Puts `item` at `index` among `list`'s other items. */
const placeAt = (item: HTMLElement, list: HTMLElement, index: number) => {
	const others = itemsOf(list).filter((other) => other !== item);
	const before = others[index] ?? null;
	if (item.parentElement === list && item.nextElementSibling === before) return;
	shifting = true;
	list.insertBefore(item, before);
	shifting = false;
};

const begin = (root: HTMLElement, item: HTMLElement): Move => {
	root.dataset.moving = "";
	item.dataset.moving = "";
	return { root, item, origin: placeOf(item), next: item.nextSibling };
};

const updateCounts = (root: HTMLElement) => {
	for (const list of listsOf(root)) {
		const count = columnOf(list)?.querySelector(".ui-kanban-count");
		if (!count) continue;
		const n = itemsOf(list).length;
		count.textContent = String(n);
		count.setAttribute("aria-label", cardCount(n));
	}
};

const send = (target: Element, type: string, detail?: unknown) =>
	target.dispatchEvent(
		detail === undefined
			? new Event(type, { bubbles: true })
			: new CustomEvent(type, { bubbles: true, detail }),
	);

/**
 * Ends a move: `drop` keeps the item where it is now, otherwise it goes back.
 * A drop somewhere new sends the board's `move` or the list's `reorder`, and
 * `input` and `change` from the hidden input holding the result.
 */
const finish = ({ root, item, origin, next }: Move, drop: boolean) => {
	delete root.dataset.moving;
	delete item.dataset.moving;
	const label = labelOf(item);
	const to = placeOf(item);
	const moved = to.list !== origin.list || to.index !== origin.index;
	const restore = () => {
		shifting = true;
		origin.list.insertBefore(item, next);
		shifting = false;
	};
	if (!drop || !moved) {
		if (moved) restore();
		focusable(item).focus({ preventScroll: true });
		announce(
			root,
			drop
				? `${label} dropped, ${whereIs(root, origin)}.`
				: `Move cancelled. ${label} is back ${whereIs(root, origin)}.`,
		);
		return;
	}
	const id = item.dataset.id ?? "";
	const board = isBoard(root);
	const detail = board
		? {
				id,
				from: columnOf(origin.list)?.dataset.id ?? "",
				to: columnOf(to.list)?.dataset.id ?? "",
				index: to.index,
			}
		: {
				id,
				from: origin.index,
				to: to.index,
				order: itemsOf(to.list).map((each) => each.dataset.id ?? ""),
			};
	announce(root, `${label} dropped, ${whereIs(root, to)}.`);
	const controlled = root.hasAttribute("data-controlled");
	if (controlled) restore();
	else if (board) updateCounts(root);
	focusable(item).focus({ preventScroll: true });
	const input = root.querySelector<HTMLInputElement>(":scope > .ui-sortable-value");
	if (input) {
		input.value = "order" in detail ? detail.order.join(",") : JSON.stringify(detail);
		send(input, "input");
		send(input, "change");
	}
	send(root, board ? "move" : "reorder", detail);
	// The Page draws the item in its new place: keep focus on it there.
	if (controlled)
		requestAnimationFrame(() =>
			requestAnimationFrame(() => {
				const now = root.querySelector<HTMLElement>(
					`.ui-sortable-item[data-id="${CSS.escape(id)}"]`,
				);
				if (now && !now.contains(document.activeElement)) focusable(now).focus();
			}),
		);
};

/** The item a key or press is for: the item itself, or its grip. */
const itemFor = (target: Element) =>
	target.classList.contains("ui-sortable-item") || target.classList.contains("ui-sortable-handle")
		? target.closest<HTMLElement>(".ui-sortable-item")
		: null;

/**
 * Space picks the focused item up and drops it; the arrows move it, Left and
 * Right across a board's columns; Home and End to either end; Escape puts it
 * back.
 */
export const onSortableKey = (event: KeyboardEvent): boolean => {
	const item = itemFor(event.target as Element);
	const root = item && rootOf(item);
	if (!item || !root) return false;
	if (!grabbed || grabbed.item !== item) {
		if (event.key !== " ") return false;
		event.preventDefault();
		if (grabbed) finish(grabbed, false);
		grabbed = begin(root, item);
		announce(
			root,
			`${labelOf(item)} picked up, ${whereIs(root, grabbed.origin)}. ` +
				`Use the arrow keys to move it, Space to drop it, Escape to cancel.`,
		);
		return true;
	}
	const move = grabbed;
	if (event.key === " " || event.key === "Escape") {
		event.preventDefault();
		event.stopPropagation();
		grabbed = undefined;
		finish(move, event.key === " ");
		return true;
	}
	const { list, index } = placeOf(item);
	const lists = listsOf(root);
	const at = lists.indexOf(list);
	const last = itemsOf(list).length - 1;
	const targets: Record<string, Place | undefined> = {
		ArrowUp: { list, index: Math.max(index - 1, 0) },
		ArrowDown: { list, index: Math.min(index + 1, last) },
		Home: { list, index: 0 },
		End: { list, index: last },
		ArrowLeft: lists[at - 1] && { list: lists[at - 1]!, index },
		ArrowRight: lists[at + 1] && { list: lists[at + 1]!, index },
	};
	const key = inlineKey(event);
	if (!(key in targets)) return false;
	event.preventDefault();
	const target = targets[key];
	if (!target) return true;
	placeAt(item, target.list, Math.min(target.index, itemsOf(target.list).length));
	focusable(item).focus({ preventScroll: true });
	focusable(item).scrollIntoView({ block: "nearest", inline: "nearest" });
	announce(root, `${labelOf(item)}, ${whereIs(root, placeOf(item))}.`);
	return true;
};

/** Focus leaving an item picked up with the keyboard puts it back. */
export const onSortableFocusOut = (event: FocusEvent): void => {
	if (!grabbed || shifting) return;
	const target = event.target as Node;
	const next = event.relatedTarget as Node | null;
	if (!grabbed.item.contains(target) || (next && grabbed.item.contains(next))) return;
	const move = grabbed;
	grabbed = undefined;
	finish(move, false);
};

/** The list the pointer is over: on a board, the column it's across. */
const listAt = (root: HTMLElement, x: number): HTMLElement | undefined => {
	const lists = listsOf(root);
	if (lists.length < 2) return lists[0];
	let best: HTMLElement | undefined;
	let distance = Infinity;
	for (const list of lists) {
		const box = (columnOf(list) ?? list).getBoundingClientRect();
		const d = x < box.left ? box.left - x : x > box.right ? x - box.right : 0;
		if (d < distance) [best, distance] = [list, d];
	}
	return best;
};

/** Where among `list`'s other items the pointer at `y` would put `item`. */
const indexAt = (list: HTMLElement, item: HTMLElement, y: number) => {
	const others = itemsOf(list).filter((other) => other !== item);
	const index = others.findIndex((other) => {
		const box = other.getBoundingClientRect();
		return y < box.top + box.height / 2;
	});
	return index < 0 ? others.length : index;
};

const INTERACTIVE = "a, button, input, select, textarea, label, summary, [contenteditable]";

/**
 * Dragging an item, by its grip if it has one, moves it in the list or across
 * a board's columns. A copy follows the pointer while the item shows where it
 * will land; Escape puts it back.
 */
export const onSortablePointerDown = (event: PointerEvent): void => {
	if (event.button !== 0 || grabbed) return;
	const target = event.target as Element;
	const item = target.closest<HTMLElement>(".ui-sortable-item");
	const root = item && rootOf(item);
	if (!item || !root) return;
	const grip = target.closest(".ui-sortable-handle");
	if (root.hasAttribute("data-handle") ? !grip : target.closest(INTERACTIVE)) return;
	event.preventDefault();
	focusable(item).focus({ preventScroll: true });
	const startX = event.clientX;
	const startY = event.clientY;
	let move: Move | undefined;
	let ghost: HTMLElement | undefined;

	const onMove = (e: PointerEvent) => {
		if (e.pointerId !== event.pointerId) return;
		if (!move) {
			if (Math.hypot(e.clientX - startX, e.clientY - startY) < THRESHOLD) return;
			const box = item.getBoundingClientRect();
			move = begin(root, item);
			ghost = item.cloneNode(true) as HTMLElement;
			ghost.classList.add("ui-sortable-ghost");
			ghost.removeAttribute("data-moving");
			ghost.removeAttribute("tabindex");
			ghost.setAttribute("aria-hidden", "true");
			ghost.inert = true;
			Object.assign(ghost.style, {
				left: `${box.left}px`,
				top: `${box.top}px`,
				width: `${box.width}px`,
				height: `${box.height}px`,
			});
			root.appendChild(ghost);
			announce(root, `${labelOf(item)} picked up, ${whereIs(root, move.origin)}.`);
		}
		ghost!.style.translate = `${e.clientX - startX}px ${e.clientY - startY}px`;
		const list = listAt(root, e.clientX);
		if (list) placeAt(item, list, indexAt(list, item, e.clientY));
	};
	const stop = (drop: boolean) => {
		removeEventListener("pointermove", onMove);
		removeEventListener("pointerup", onUp);
		removeEventListener("pointercancel", onCancel);
		removeEventListener("keydown", onKey, true);
		ghost?.remove();
		if (!move) return;
		finish(move, drop);
		// The press that ended a drag isn't a click on what's under it.
		const swallow = (e: Event) => e.stopPropagation();
		addEventListener("click", swallow, { capture: true, once: true });
		setTimeout(() => removeEventListener("click", swallow, { capture: true }));
	};
	const onUp = (e: PointerEvent) => e.pointerId === event.pointerId && stop(true);
	const onCancel = (e: PointerEvent) => e.pointerId === event.pointerId && stop(false);
	const onKey = (e: KeyboardEvent) => {
		if (e.key !== "Escape" || !move) return;
		e.preventDefault();
		e.stopPropagation();
		stop(false);
	};
	addEventListener("pointermove", onMove);
	addEventListener("pointerup", onUp);
	addEventListener("pointercancel", onCancel);
	addEventListener("keydown", onKey, true);
};
