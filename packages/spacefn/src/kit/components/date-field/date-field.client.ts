import { inlineKey } from "../../core/keys.client.ts";
/**
 * Date fields and time pickers: each part is typed in its own box. Digits
 * fill the box and move on once it can take no more, the arrow keys step it
 * or move between boxes, Backspace empties it. When every box is filled, the
 * hidden input takes the value and fires `input` and `change`; a Page's
 * `onInput` and Datastar's `data-bind` both see it.
 */
import { compose, type Fields, type Part, parse, text } from "./segments.ts";

type Box = HTMLElement & { dataset: { segment: Part } };

const groupOf = (el: Element) => el.closest<HTMLElement>(".ui-date-field");
const boxesIn = (group: Element) =>
	[...group.querySelectorAll<Box>(".ui-date-segment")].filter(
		(box) => box.getAttribute("aria-disabled") !== "true",
	);
const boxIn = (target: EventTarget | null) =>
	target instanceof HTMLElement && target.classList.contains("ui-date-segment")
		? (target as Box)
		: undefined;

const labelsOf = (box: Box) =>
	(box.dataset.periods?.split("|") ?? ["AM", "PM"]) as unknown as readonly [string, string];
const bounds = (box: Box) =>
	[+box.getAttribute("aria-valuemin")!, +box.getAttribute("aria-valuemax")!] as const;
const shapeOf = (group: HTMLElement) => ({
	date: group.hasAttribute("data-date"),
	time: group.hasAttribute("data-time"),
	seconds: group.hasAttribute("data-seconds"),
});
const hour12 = (group: Element) => !!group.querySelector('[data-segment="dayPeriod"]');

/** Shows `n` in the box, or its placeholder while it's empty or part-typed. */
const show = (box: Box, n: number | undefined, typed?: string) => {
	if (n === undefined) {
		delete box.dataset.value;
		box.removeAttribute("aria-valuenow");
		box.setAttribute("aria-valuetext", box.dataset.emptyText ?? "Empty");
	} else {
		box.dataset.value = String(n);
		box.setAttribute("aria-valuenow", String(n));
		box.setAttribute("aria-valuetext", text(box.dataset.segment, n, labelsOf(box)));
	}
	box.toggleAttribute("data-empty", n === undefined && !typed);
	box.textContent = typed
		? typed.padStart(box.dataset.segment === "year" ? 4 : 2, "0")
		: n === undefined
			? (box.dataset.placeholder ?? box.textContent)
			: text(box.dataset.segment, n, labelsOf(box));
};

/** Writes the boxes' value to the hidden input when it changes. */
const sync = (group: HTMLElement) => {
	const input = group.querySelector<HTMLInputElement>(":scope > .ui-date-field-value");
	if (!input) return;
	const fields: Fields = {};
	for (const box of group.querySelectorAll<Box>(".ui-date-segment"))
		if (box.dataset.value !== undefined) fields[box.dataset.segment] = +box.dataset.value;
	const value = compose(fields, shapeOf(group), hour12(group));
	// A day past its month's end is shown as its last.
	const day = group.querySelector<Box>('[data-segment="day"]');
	if (value && day && fields.day !== undefined && +value.slice(8, 10) !== fields.day)
		show(day, +value.slice(8, 10));
	const { min, max } = group.dataset;
	const out = !!value && ((!!min && value < min) || (!!max && value > max));
	group.toggleAttribute("data-out-of-range", out);
	if (input.value === value) return;
	input.value = value;
	input.dispatchEvent(new Event("input", { bubbles: true }));
	input.dispatchEvent(new Event("change", { bubbles: true }));
};

/** Puts a whole value in the boxes, as a picked time does. */
const fill = (group: HTMLElement, value: string) => {
	const fields = parse(value, shapeOf(group), hour12(group));
	for (const box of group.querySelectorAll<Box>(".ui-date-segment")) {
		const n = fields[box.dataset.segment];
		if (n !== undefined) show(box, n);
	}
	sync(group);
};

const move = (box: Box, by: number) => {
	const group = groupOf(box);
	if (!group) return;
	const boxes = boxesIn(group);
	boxes[boxes.indexOf(box) + by]?.focus();
};

const type = (box: Box, digit: string) => {
	const [min, max] = bounds(box);
	const width = box.dataset.segment === "year" ? 4 : 2;
	let typed = (box.dataset.typed ?? "") + digit;
	if (+typed > max || typed.length > width) typed = digit;
	const n = +typed;
	const done = typed.length === width || n * 10 > max;
	if (n < min && !done) {
		box.dataset.typed = typed;
		show(box, undefined, typed);
		return;
	}
	if (done) delete box.dataset.typed;
	else box.dataset.typed = typed;
	show(box, Math.max(n, min), done ? undefined : typed);
	if (done) move(box, 1);
};

const step = (box: Box, by: 1 | -1) => {
	const [min, max] = bounds(box);
	const group = groupOf(box);
	const size = box.dataset.segment === "minute" ? +(group?.dataset.step ?? 1) : 1;
	const now = box.dataset.value;
	if (now === undefined) return show(box, by > 0 ? min : max);
	const span = max - min + 1;
	// Steps land on multiples of the step, so 9:07 steps to 9:15 by fifteens.
	const next =
		by > 0 ? Math.floor(+now / size) * size + size : Math.ceil(+now / size) * size - size;
	show(box, ((((next - min) % span) + span) % span) + min);
};

export const onDateFieldKey = (event: KeyboardEvent): void => {
	const box = boxIn(event.target);
	const group = box && groupOf(box);
	if (!box || !group || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
	const key = inlineKey(event);
	const period = box.dataset.segment === "dayPeriod";
	if (/^\d$/.test(key) && !period) type(box, key);
	else if (period && /^[ap]$/i.test(key)) {
		show(box, key.toLowerCase() === "a" ? 0 : 1);
		move(box, 1);
	} else if (key === "ArrowUp") step(box, 1);
	else if (key === "ArrowDown") step(box, -1);
	else if (key === "Home") show(box, bounds(box)[0]);
	else if (key === "End") show(box, bounds(box)[1]);
	else if (key === "ArrowLeft") move(box, -1);
	else if (key === "ArrowRight") move(box, 1);
	else if (key === "Backspace" || key === "Delete") {
		const typed = box.dataset.typed?.slice(0, -1);
		if (typed) {
			box.dataset.typed = typed;
			show(box, undefined, typed);
		} else {
			delete box.dataset.typed;
			show(box, undefined);
		}
	} else return;
	event.preventDefault();
	if (!/^\d$/.test(key)) delete box.dataset.typed;
	sync(group);
};

/** A part-typed box keeps what it has once left: `1` in the hour box is 1. */
export const onDateFieldBlur = (event: FocusEvent): void => {
	const box = boxIn(event.target);
	if (!box?.dataset.typed) return;
	const [min] = bounds(box);
	const n = +box.dataset.typed;
	delete box.dataset.typed;
	show(box, n < min ? undefined : n);
	const group = groupOf(box);
	if (group) sync(group);
};

/** A press on the field, outside its boxes, goes to its first empty box. */
export const onDateFieldPointerDown = (event: PointerEvent): void => {
	const target = event.target as Element | null;
	if (!target?.closest || boxIn(target) || target.closest("button, [popover]")) return;
	const group = target.closest<HTMLElement>(".ui-date-field");
	if (!group) return;
	const boxes = boxesIn(group);
	const box = boxes.find((b) => b.hasAttribute("data-empty")) ?? boxes[0];
	if (!box) return;
	event.preventDefault();
	box.focus();
};

/** A time picked from a time picker's list. */
export const onTimeOptionClick = (event: MouseEvent): void => {
	const option = (event.target as Element | null)?.closest?.<HTMLElement>(".ui-time-option");
	const list = option?.closest<HTMLElement>(".ui-time-list");
	const group = list && groupOf(list);
	if (!option || !list || !group) return;
	for (const o of list.querySelectorAll(".ui-time-option"))
		o.setAttribute("aria-selected", String(o === option));
	fill(group, option.dataset.value ?? "");
	list.hidePopover();
	group.querySelector<HTMLElement>(".ui-input-group-button")?.focus();
};

/** An opened list shows its picked time, or the nearest after the one typed. */
export const onTimeListToggle = (event: Event): void => {
	const list = event.target as HTMLElement;
	if (!list.classList?.contains("ui-time-list") || (event as ToggleEvent).newState !== "open")
		return;
	const value = groupOf(list)?.querySelector<HTMLInputElement>(".ui-date-field-value")?.value;
	const options = [...list.querySelectorAll<HTMLElement>(".ui-time-option")];
	const at =
		options.find((o) => o.getAttribute("aria-selected") === "true") ??
		(value ? options.find((o) => (o.dataset.value ?? "") >= value.slice(0, 5)) : undefined) ??
		options[0];
	at?.scrollIntoView({ block: "center" });
	at?.focus();
};

/** Up and Down move through an open time list. */
export const onTimeListKey = (event: KeyboardEvent): void => {
	const option = (event.target as Element | null)?.closest?.<HTMLElement>(".ui-time-option");
	if (!option || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
	event.preventDefault();
	const next =
		event.key === "ArrowDown" ? option.nextElementSibling : option.previousElementSibling;
	(next as HTMLElement | null)?.focus();
};
