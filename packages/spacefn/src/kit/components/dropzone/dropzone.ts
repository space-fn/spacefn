import { type Child, el, iconNode, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";

export interface DropzoneOptions {
	readonly name?: string;
	readonly id?: string;
	/** What the picker offers and a drop takes: `image/*`, `.pdf,.csv`. */
	readonly accept?: string;
	readonly multiple?: boolean;
	readonly required?: boolean;
	readonly disabled?: boolean;
	readonly invalid?: boolean;
	/** The zone's words; "Drop files here" by default. */
	readonly title?: string;
	/** A line under it, such as the kinds and sizes taken. */
	readonly description?: string;
	/** The button's words; "Browse" by default. */
	readonly browse?: string;
}

export const dropzoneInputNode = (o: DropzoneOptions = {}): Node =>
	el("input", {
		class: "ui-dropzone-input",
		type: "file",
		name: o.name,
		id: o.id,
		accept: o.accept,
		multiple: o.multiple,
		required: o.required,
		disabled: o.disabled,
		"aria-invalid": o.invalid ? "true" : undefined,
	});

/**
 * A zone that takes files dropped on it or picked with its button: a label
 * around a file input, so a press anywhere opens the picker and forms send
 * the files. It shows `data-drag-over` while files are dragged over it.
 */
export const dropzoneNode = (o: DropzoneOptions = {}, input: Child = dropzoneInputNode(o)): Node =>
	el(
		"label",
		{ class: "ui-dropzone", "data-disabled": o.disabled ? "" : undefined },
		input,
		el("span", { class: "ui-dropzone-icon" }, iconNode("upload")),
		el(
			"span",
			{ class: "ui-dropzone-text" },
			el("span", { class: "ui-dropzone-title" }, o.title ?? kitText("dropzone.title")),
			o.description === undefined
				? undefined
				: el("span", { class: "ui-dropzone-description" }, o.description),
		),
		el(
			"span",
			{ class: "ui-button", "data-variant": "outline", "data-size": "sm", "aria-hidden": "true" },
			o.browse ?? kitText("dropzone.browse"),
		),
	);
