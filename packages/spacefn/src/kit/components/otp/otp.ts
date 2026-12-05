import { type Child, el, type Node } from "../../core/node.ts";

export interface OtpOptions {
	readonly name?: string;
	readonly id?: string;
	/** How many characters, 6 by default. */
	readonly length?: number;
	/** `numeric` by default; `alphanumeric` takes letters too. */
	readonly pattern?: "numeric" | "alphanumeric";
	/** The code so far. */
	readonly value?: string;
	/** The input's accessible name, when no `<label>` points at it. */
	readonly label?: string;
}

/**
 * The one native input that holds the code, so paste, autofill
 * (`one-time-code`), undo and forms work as they do everywhere. It lies
 * unseen over the boxes, which show what it holds.
 */
export const otpInputNode = (o: OtpOptions = {}): Node => {
	const length = o.length ?? 6;
	const numeric = o.pattern !== "alphanumeric";
	return el("input", {
		class: "ui-otp-input",
		name: o.name,
		id: o.id,
		value: o.value,
		"aria-label": o.label,
		inputmode: numeric ? "numeric" : "text",
		autocomplete: "one-time-code",
		maxlength: length,
		minlength: length,
		pattern: numeric ? `\\d{${length}}` : `[A-Za-z0-9]{${length}}`,
		spellcheck: "false",
	});
};

/**
 * A one-time code: a box per character, over which lies one input
 * (`otpInputNode`, or the Page's own builder of it). `defineGestures` keeps
 * the boxes in step with the input as it's typed in.
 */
export const otpNode = (o: OtpOptions = {}, input: Child = otpInputNode(o)): Node => {
	const length = o.length ?? 6;
	const chars = (o.value ?? "").split("");
	return el(
		"div",
		{ class: "ui-otp" },
		input,
		el(
			"div",
			{ class: "ui-otp-slots", "aria-hidden": "true" },
			...Array.from({ length }, (_, i) =>
				el("div", { class: "ui-otp-slot", "data-char": chars[i] }),
			),
		),
	);
};
