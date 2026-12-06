/**
 * The arrow keys of a control that lies along the line of text. Right to left,
 * as in Arabic or Hebrew, what comes next is to the left, so Arrow Left moves
 * on and Arrow Right moves back.
 */

const TURNED: Readonly<Record<string, string>> = {
	ArrowLeft: "ArrowRight",
	ArrowRight: "ArrowLeft",
};

/** `key` as a control written left to right would get it: the side arrows swap when `direction` is `rtl`. */
export const turnedKey = (key: string, direction: string): string =>
	direction === "rtl" ? (TURNED[key] ?? key) : key;

/** The event's key, with the side arrows swapped where its target is laid out right to left. */
export const inlineKey = (event: KeyboardEvent): string =>
	event.target instanceof Element
		? turnedKey(event.key, getComputedStyle(event.target).direction)
		: event.key;
