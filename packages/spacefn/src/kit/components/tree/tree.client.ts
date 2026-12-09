/**
 * Moving a tree's items, by pointer and by keyboard. A movable tree draws
 * `[data-tree-move]` around its `.ui-tree`. An item is dropped before, after
 * or into another; the tree itself doesn't change: the script sends where it
 * went, and what listens (a Page's Model) moves it.
 */

import type { TreeMove } from "./tree.ts";

type Position = "before" | "inside" | "after";

interface Target {
	readonly item: HTMLElement;
	readonly position: Position;
}

interface Grab {
	readonly root: HTMLElement;
	readonly item: HTMLElement;
	target: Target | undefined;
}

/** How far, in pixels, the pointer goes before a press becomes a drag. */
const THRESHOLD = 4;

/** The item picked up with the keyboard, if any. */
let grabbed: Grab | undefined;

const rootOf = (node: Element) => node.closest<HTMLElement>("[data-tree-move]");

const itemsIn = (group: Element | null) =>
	group
		? [...group.children].filter((child): child is HTMLElement =>
				child.classList.contains("ui-tree-item"),
			)
		: [];

/** The item a label is for, when the label is its own (not a nested item's). */
const itemOfLabel = (label: Element) => {
	const item = label.closest<HTMLElement>(".ui-tree-item");
	return item && (label.parentElement === item || label.parentElement?.parentElement === item)
		? item
		: null;
};

const labelOf = (item: HTMLElement) =>
	item.querySelector<HTMLElement>(":scope > .ui-tree-label, :scope > details > .ui-tree-label");

const nameOf = (item: HTMLElement) =>
	labelOf(item)?.textContent?.trim() || item.dataset.id || "Item";

/** The item holding `item`, or null at the top level. */
const parentOf = (item: HTMLElement) =>
	item.parentElement?.closest<HTMLElement>(".ui-tree-item") ?? null;

const childrenOf = (item: HTMLElement) =>
	itemsIn(item.querySelector(":scope > details > .ui-tree-group"));

const announce = (root: HTMLElement, text: string) => {
	const status = root.querySelector(":scope > .ui-tree-status");
	if (status) status.textContent = text;
};

const mark = (grab: Grab, target: Target | undefined) => {
	if (grab.target) delete grab.target.item.dataset.drop;
	grab.target = target;
	if (target) target.item.dataset.drop = target.position;
};

/** Where a drop at `target` puts `item`: its new parent and its index among that parent's children. */
const moveFor = (item: HTMLElement, { item: at, position }: Target): TreeMove => {
	const id = item.dataset.id ?? "";
	if (position === "inside")
		return {
			id,
			parent: at.dataset.id ?? null,
			index: childrenOf(at).filter((child) => child !== item).length,
		};
	const parent = parentOf(at);
	const siblings = itemsIn(at.parentElement).filter((sibling) => sibling !== item);
	return {
		id,
		parent: parent?.dataset.id ?? null,
		index: siblings.indexOf(at) + (position === "after" ? 1 : 0),
	};
};

/** Where `item` is now, as a move would say it. */
const placeOf = (item: HTMLElement): TreeMove => ({
	id: item.dataset.id ?? "",
	parent: parentOf(item)?.dataset.id ?? null,
	index: itemsIn(item.parentElement).indexOf(item),
});

const words = ({ item, position }: Target) =>
	`${position === "inside" ? "into" : position} ${nameOf(item)}`;

const send = (target: Element, type: string, detail?: unknown) =>
	target.dispatchEvent(
		detail === undefined
			? new Event(type, { bubbles: true })
			: new CustomEvent(type, { bubbles: true, detail }),
	);

/** Ends a move: `drop` sends where the item went, if it went somewhere new. */
const finish = (grab: Grab, drop: boolean) => {
	const { root, item, target } = grab;
	mark(grab, undefined);
	delete root.dataset.moving;
	delete item.dataset.moving;
	const name = nameOf(item);
	const move = drop && target ? moveFor(item, target) : undefined;
	const here = placeOf(item);
	if (!move || (move.parent === here.parent && move.index === here.index)) {
		announce(root, drop ? `${name} dropped where it was.` : `Move cancelled.`);
		return;
	}
	announce(root, `${name} dropped ${words(target!)}.`);
	const input = root.querySelector<HTMLInputElement>(":scope > .ui-tree-value");
	if (input) {
		input.value = JSON.stringify(move);
		send(input, "input");
		send(input, "change");
	}
	send(root, "move", move);
	// The Page draws the item in its new place: keep focus on it there.
	if (root.hasAttribute("data-controlled"))
		requestAnimationFrame(() =>
			requestAnimationFrame(() => {
				const now = root.querySelector<HTMLElement>(
					`.ui-tree-item[data-id="${CSS.escape(move.id)}"]`,
				);
				const label = now && labelOf(now);
				if (label && !label.contains(document.activeElement)) label.focus();
			}),
		);
};

const begin = (root: HTMLElement, item: HTMLElement): Grab => {
	root.dataset.moving = "";
	item.dataset.moving = "";
	return { root, item, target: undefined };
};

/**
 * The places the keys step through, top to bottom: before and into each item
 * that shows, and after the last of each group, past its nested items. Not
 * into the moving item or anything under it.
 */
const targetsOf = (root: HTMLElement, moving: HTMLElement): Target[] => {
	const targets: Target[] = [];
	const walk = (group: Element | null) => {
		const items = itemsIn(group);
		for (const item of items) {
			targets.push({ item, position: "before" });
			if (item === moving) continue;
			targets.push({ item, position: "inside" });
			const details = item.querySelector<HTMLDetailsElement>(":scope > details");
			if (details?.open) walk(details.querySelector(":scope > .ui-tree-group"));
		}
		const last = items.at(-1);
		if (last) targets.push({ item: last, position: "after" });
	};
	walk(root.querySelector(":scope > .ui-tree"));
	return targets;
};

/** The label a key or press is for, when it's a movable tree's. */
const itemFor = (target: Element) => {
	if (!target.classList.contains("ui-tree-label")) return null;
	const item = itemOfLabel(target);
	return item && rootOf(item) ? item : null;
};

/** Space picks the focused item up and drops it; Up and Down step through where it can go; Escape cancels. */
export const onTreeKey = (event: KeyboardEvent): boolean => {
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
			`${nameOf(item)} picked up. Use Up and Down to choose where it goes, Space to drop it, Escape to cancel.`,
		);
		return true;
	}
	const grab = grabbed;
	if (event.key === " " || event.key === "Escape") {
		event.preventDefault();
		event.stopPropagation();
		grabbed = undefined;
		finish(grab, event.key === " ");
		return true;
	}
	if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return false;
	event.preventDefault();
	const targets = targetsOf(root, item);
	const now = grab.target
		? targets.findIndex((t) => t.item === grab.target!.item && t.position === grab.target!.position)
		: targets.findIndex((t) => t.item === item && t.position === "before");
	const next =
		targets[Math.max(0, Math.min(targets.length - 1, now + (event.key === "ArrowUp" ? -1 : 1)))];
	if (!next) return true;
	mark(grab, next);
	labelOf(next.item)?.scrollIntoView({ block: "nearest" });
	announce(root, words(next));
	return true;
};

/** Focus leaving an item picked up with the keyboard cancels the move. */
export const onTreeFocusOut = (event: FocusEvent): void => {
	if (!grabbed) return;
	const label = labelOf(grabbed.item);
	if (!label || event.target !== label) return;
	const grab = grabbed;
	grabbed = undefined;
	finish(grab, false);
};

/** Where over `label` the pointer at `y` drops: its top quarter before, its bottom quarter after, else into it. */
const positionAt = (label: Element, y: number): Position => {
	const box = label.getBoundingClientRect();
	const at = (y - box.top) / box.height;
	return at < 0.25 ? "before" : at > 0.75 ? "after" : "inside";
};

/**
 * Dragging an item's label drops it before, after or into the item under the
 * pointer, which shows a line or a ring for where it goes; Escape cancels.
 */
export const onTreePointerDown = (event: PointerEvent): void => {
	if (event.button !== 0 || grabbed) return;
	const label = (event.target as Element).closest(".ui-tree-label");
	const item = label && itemFor(label);
	const root = item && rootOf(item);
	if (!label || !item || !root) return;
	// No native link drag or text selection: the press may become a move.
	event.preventDefault();
	(label as HTMLElement).focus({ preventScroll: true });
	const startX = event.clientX;
	const startY = event.clientY;
	let grab: Grab | undefined;

	const onMove = (e: PointerEvent) => {
		if (e.pointerId !== event.pointerId) return;
		if (!grab) {
			if (Math.hypot(e.clientX - startX, e.clientY - startY) < THRESHOLD) return;
			grab = begin(root, item);
			announce(root, `${nameOf(item)} picked up.`);
		}
		const over = document.elementFromPoint(e.clientX, e.clientY)?.closest(".ui-tree-label");
		const at = over && itemOfLabel(over);
		const target =
			at && rootOf(at) === root && !item.contains(at)
				? { item: at, position: positionAt(over, e.clientY) }
				: undefined;
		if (target?.item !== grab.target?.item || target?.position !== grab.target?.position)
			mark(grab, target);
	};
	const stop = (drop: boolean) => {
		removeEventListener("pointermove", onMove);
		removeEventListener("pointerup", onUp);
		removeEventListener("pointercancel", onCancel);
		removeEventListener("keydown", onKey, true);
		if (!grab) return;
		finish(grab, drop);
		// The press that ended a drag isn't a click on what's under it.
		const swallow = (e: Event) => e.stopPropagation();
		addEventListener("click", swallow, { capture: true, once: true });
		setTimeout(() => removeEventListener("click", swallow, { capture: true }));
	};
	const onUp = (e: PointerEvent) => e.pointerId === event.pointerId && stop(true);
	const onCancel = (e: PointerEvent) => e.pointerId === event.pointerId && stop(false);
	const onKey = (e: KeyboardEvent) => {
		if (e.key !== "Escape" || !grab) return;
		e.preventDefault();
		e.stopPropagation();
		stop(false);
	};
	addEventListener("pointermove", onMove);
	addEventListener("pointerup", onUp);
	addEventListener("pointercancel", onCancel);
	addEventListener("keydown", onKey, true);
};
