import { cx, el, iconNode, slot, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";
import { textareaNode } from "../field/field.ts";

export interface ComposerOptions {
	/** The field the text is sent in, `message` by default. */
	readonly name?: string;
	readonly id?: string;
	/** The field's name for screen readers, `Message` by default. */
	readonly label?: string;
	/** `Write a message…` by default. */
	readonly placeholder?: string;
	/** The most lines it grows to before it scrolls, 6 by default. */
	readonly maxRows?: number;
	/** The send button's name for screen readers, `Send` by default. */
	readonly sendLabel?: string;
	/** Buttons before the field, such as one that attaches a file. */
	readonly attach?: unknown;
	readonly disabled?: boolean;
}

/** The text field a composer writes in: a Kit textarea that grows with its text. */
export const composerInputNode = (o: ComposerOptions = {}): Node => {
	const area = textareaNode({
		name: o.name ?? "message",
		...(o.id === undefined ? {} : { id: o.id }),
		placeholder: o.placeholder ?? kitText("chat.placeholder"),
		rows: 1,
		autoGrow: true,
		maxRows: o.maxRows ?? 6,
	});
	return {
		...area,
		attrs: {
			...area.attrs,
			class: cx(area.attrs.class as string, "ui-composer-input"),
			"aria-label": o.label ?? kitText("chat.message"),
			enterkeyhint: "send",
			disabled: o.disabled,
		},
	};
};

/**
 * A form for writing a message: Enter sends it, Shift+Enter starts a new
 * line, and the field grows with the text. `attach` goes before the field and
 * children, such as the files attached, above it. A Page gets `onSend`; with
 * `defineUi()`, handle the form's `submit`.
 */
export const composerNode = (o: ComposerOptions = {}, input?: unknown): Node =>
	el(
		"form",
		{ class: "ui-composer", "data-disabled": o.disabled },
		o.attach !== undefined && el("div", { class: "ui-composer-attach" }, slot(o.attach)),
		input === undefined ? composerInputNode(o) : slot(input),
		el(
			"button",
			{
				type: "submit",
				class: "ui-button ui-composer-send",
				"data-size": "icon",
				"aria-label": o.sendLabel ?? kitText("chat.send"),
				disabled: o.disabled,
			},
			iconNode("send"),
		),
	);
