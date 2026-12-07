/**
 * Keeps a one-time code's boxes in step with its input: each box shows its
 * character, and the box the caret is in is marked. A click on a box puts the
 * caret there, selecting its character so typing replaces it.
 */

const inputOf = (target: EventTarget | null) =>
	target instanceof HTMLInputElement && target.classList.contains("ui-otp-input")
		? target
		: undefined;

const slotsOf = (input: HTMLInputElement) => [
	...(input.parentElement?.querySelectorAll<HTMLElement>(":scope > .ui-otp-slots > .ui-otp-slot") ??
		[]),
];

/** Shows the input's characters in the boxes, and marks the caret's box while focused. */
const sync = (input: HTMLInputElement, focused = document.activeElement === input) => {
	const slots = slotsOf(input);
	const chars = input.value.split("");
	const at = Math.min(input.selectionStart ?? chars.length, slots.length - 1);
	slots.forEach((slot, i) => {
		const char = chars[i];
		if (char === undefined) slot.removeAttribute("data-char");
		else if (slot.dataset.char !== char) slot.dataset.char = char;
		slot.toggleAttribute("data-active", focused && i === at);
	});
};

/** Keeps only the characters the code takes, before the field's own listeners see them. */
export const onOtpInput = (event: Event): void => {
	const input = inputOf(event.target);
	if (!input) return;
	const kept = input.value.replace(input.inputMode === "numeric" ? /\D/g : /[^A-Za-z0-9]/g, "");
	if (kept !== input.value) input.value = kept;
	sync(input);
};

/** A press on a box puts the caret in it, or after the last character typed. */
export const onOtpPointerDown = (event: PointerEvent): void => {
	const input = inputOf(event.target);
	if (!input || input.disabled) return;
	const slots = slotsOf(input);
	const i = slots.findIndex((slot) => {
		const box = slot.getBoundingClientRect();
		return event.clientX < box.right;
	});
	const at = Math.min(i < 0 ? slots.length - 1 : i, input.value.length);
	event.preventDefault();
	input.focus();
	if (at < input.value.length) input.setSelectionRange(at, at + 1);
	else input.setSelectionRange(at, at);
	sync(input);
};

/** The caret moving, or focus coming or going, moves the marked box. */
export const onOtpSelection = (): void => {
	const input = inputOf(document.activeElement);
	if (input) sync(input);
};

export const onOtpFocus = (event: FocusEvent): void => {
	const input = inputOf(event.target);
	if (input) sync(input, event.type === "focusin");
};
