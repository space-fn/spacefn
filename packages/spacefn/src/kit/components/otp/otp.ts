import { el, type Node } from "../../core/node.ts";

export interface OtpOptions {
	readonly name?: string;
	readonly id?: string;
	/** How many characters, 6 by default. */
	readonly length?: number;
	/** `numeric` by default; `alphanumeric` takes letters too. */
	readonly pattern?: "numeric" | "alphanumeric";
}

/**
 * A one-time code: one native input drawn as a box per character, so paste,
 * autofill (`one-time-code`) and the keyboard work as they do everywhere.
 */
export const otpNode = (o: OtpOptions = {}): Node => {
	const length = o.length ?? 6;
	const numeric = o.pattern !== "alphanumeric";
	return el("input", {
		class: "ui-otp",
		name: o.name,
		id: o.id,
		inputmode: numeric ? "numeric" : "text",
		autocomplete: "one-time-code",
		maxlength: length,
		minlength: length,
		pattern: numeric ? `\\d{${length}}` : `[A-Za-z0-9]{${length}}`,
		spellcheck: "false",
		style: `--length: ${length}`,
	});
};
