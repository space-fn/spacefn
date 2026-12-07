import { inlineKey } from "../../core/keys.client.ts";

/** The smallest a panel gets, in pixels, and how far one arrow key press moves the line. */
const MIN = 32;
const STEP = 0.05;

interface Pair {
	readonly group: HTMLElement;
	readonly before: HTMLElement;
	readonly after: HTMLElement;
	readonly vertical: boolean;
}

const pairOf = (handle: HTMLElement): Pair | undefined => {
	const group = handle.parentElement;
	const before = handle.previousElementSibling as HTMLElement | null;
	const after = handle.nextElementSibling as HTMLElement | null;
	if (!group?.classList.contains("ui-resizable") || !before || !after) return undefined;
	return { group, before, after, vertical: group.dataset.direction === "vertical" };
};

const sizeOf = (panel: HTMLElement, vertical: boolean) => {
	const box = panel.getBoundingClientRect();
	return vertical ? box.height : box.width;
};

/**
 * Gives `before` `size` pixels of the pair's space and `after` the rest. Every
 * panel's share becomes its size in pixels, so the panels keep their proportions
 * when the group itself resizes.
 */
const share = (handle: HTMLElement, { group, before, after, vertical }: Pair, size: number) => {
	const panels = [...group.children].filter((child): child is HTMLElement =>
		child.classList.contains("ui-resizable-panel"),
	);
	const sizes = new Map(panels.map((panel) => [panel, sizeOf(panel, vertical)]));
	const total = sizes.get(before)! + sizes.get(after)!;
	const next = Math.min(Math.max(size, MIN), total - MIN);
	sizes.set(before, next);
	sizes.set(after, total - next);
	for (const [panel, px] of sizes) panel.style.flexGrow = String(px);
	const whole = [...sizes.values()].reduce((sum, px) => sum + px, 0);
	handle.setAttribute("aria-valuenow", String(Math.round((next / whole) * 100)));
};

/** Dragging a resizable handle moves the line between its two panels. */
export const onResizePointerDown = (event: PointerEvent): void => {
	const handle = (event.target as Element).closest<HTMLElement>(".ui-resizable-handle");
	const pair = handle && event.button === 0 ? pairOf(handle) : undefined;
	if (!handle || !pair) return;
	event.preventDefault();
	const start = pair.vertical ? event.clientY : event.clientX;
	const from = sizeOf(pair.before, pair.vertical);
	handle.setPointerCapture(event.pointerId);
	handle.focus();
	// Right to left the first panel is the right one: it grows as the pointer goes left.
	const turn = !pair.vertical && getComputedStyle(handle).direction === "rtl" ? -1 : 1;
	const move = (e: PointerEvent) =>
		share(handle, pair, from + turn * ((pair.vertical ? e.clientY : e.clientX) - start));
	const end = () => {
		handle.removeEventListener("pointermove", move);
		handle.removeEventListener("pointerup", end);
		handle.removeEventListener("pointercancel", end);
	};
	handle.addEventListener("pointermove", move);
	handle.addEventListener("pointerup", end);
	handle.addEventListener("pointercancel", end);
};

/** The arrow keys move a focused handle by a twentieth of the pair; Home and End all the way. */
export const onResizeKey = (event: KeyboardEvent): boolean => {
	const handle = (event.target as Element).closest<HTMLElement>(".ui-resizable-handle");
	const pair = handle ? pairOf(handle) : undefined;
	if (!handle || !pair) return false;
	const before = sizeOf(pair.before, pair.vertical);
	const total = before + sizeOf(pair.after, pair.vertical);
	const back = pair.vertical ? "ArrowUp" : "ArrowLeft";
	const forward = pair.vertical ? "ArrowDown" : "ArrowRight";
	const sizes: Record<string, number> = {
		[back]: before - total * STEP,
		[forward]: before + total * STEP,
		Home: 0,
		End: total,
	};
	const size = sizes[pair.vertical ? event.key : inlineKey(event)];
	if (size === undefined) return false;
	event.preventDefault();
	share(handle, pair, size);
	return true;
};

/** A handle says which way it moves as it takes focus. */
export const onResizeFocus = (event: FocusEvent): void => {
	const handle = (event.target as Element).closest?.<HTMLElement>(".ui-resizable-handle");
	const pair = handle ? pairOf(handle) : undefined;
	if (!handle || !pair) return;
	handle.setAttribute("aria-orientation", pair.vertical ? "horizontal" : "vertical");
	if (!handle.hasAttribute("aria-valuenow")) {
		const before = sizeOf(pair.before, pair.vertical);
		const whole = sizeOf(pair.group, pair.vertical);
		handle.setAttribute("aria-valuenow", String(Math.round((before / whole) * 100)));
	}
};
