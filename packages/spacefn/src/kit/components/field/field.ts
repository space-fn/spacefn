import { el, type Node } from "../../core/node.ts";

export interface InputOptions {
	readonly type?: string;
	readonly name?: string;
	readonly id?: string;
	readonly value?: string;
	readonly placeholder?: string | undefined;
	/** What the browser may fill it with, such as `email` or `name`. */
	readonly autocomplete?: string;
	readonly required?: boolean;
	readonly invalid?: boolean;
}

/** A text input. `:user-invalid` marks it once the user has left it invalid. */
export const inputNode = (o: InputOptions = {}): Node =>
	el("input", {
		class: "ui-input",
		type: o.type ?? "text",
		name: o.name,
		id: o.id,
		value: o.value,
		placeholder: o.placeholder,
		autocomplete: o.autocomplete,
		required: o.required,
		"aria-invalid": o.invalid ? "true" : undefined,
	});

export interface TextareaOptions {
	readonly name?: string;
	readonly id?: string;
	readonly placeholder?: string | undefined;
	/** Its height in lines; the least it shrinks to with `autoGrow`. */
	readonly rows?: number | undefined;
	/** Grows and shrinks with its text, from `rows` up, in place of scrolling. */
	readonly autoGrow?: boolean | undefined;
	/** With `autoGrow`, the most lines it grows to before it scrolls. */
	readonly maxRows?: number | undefined;
	readonly required?: boolean;
	readonly invalid?: boolean;
}

const rowsStyle = (rows?: number, maxRows?: number) =>
	[rows !== undefined && `--ui-rows: ${rows}`, maxRows !== undefined && `--ui-max-rows: ${maxRows}`]
		.filter(Boolean)
		.join("; ") || undefined;

/** A text area: a fixed `rows` high that scrolls, or one that fits its text with `autoGrow`. */
export const textareaNode = (o: TextareaOptions = {}): Node =>
	el("textarea", {
		class: "ui-textarea",
		name: o.name,
		id: o.id,
		placeholder: o.placeholder,
		rows: o.rows,
		"data-auto-grow": o.autoGrow,
		style: o.autoGrow ? rowsStyle(o.rows, o.maxRows) : undefined,
		required: o.required,
		"aria-invalid": o.invalid ? "true" : undefined,
	});

export interface LabelOptions {
	/** The control's id. */
	readonly for?: string;
}

export const labelNode = (o: LabelOptions = {}): Node =>
	el("label", { class: "ui-label", for: o.for });

export interface FieldOptions {
	readonly orientation?: "vertical" | "horizontal" | undefined;
	readonly invalid?: boolean;
}

/**
 * A label, its control, a description and an error, stacked. A field shows its
 * error when it's `invalid`, or once its control is `:user-invalid`.
 */
export const fieldNode = (o: FieldOptions = {}): Node =>
	el("div", {
		class: "ui-field",
		role: "group",
		"data-orientation": o.orientation === "horizontal" ? "horizontal" : undefined,
		"data-invalid": o.invalid,
	});
export const fieldLabelNode = (o: LabelOptions = {}): Node =>
	el("label", { class: "ui-field-label", for: o.for });
export const fieldDescriptionNode = (o: { readonly id?: string } = {}): Node =>
	el("p", { class: "ui-field-description", id: o.id });
export const fieldErrorNode = (o: { readonly id?: string } = {}): Node =>
	el("p", { class: "ui-field-error", id: o.id, role: "alert" });
/** Fields under one legend. */
export const fieldSetNode = (): Node => el("fieldset", { class: "ui-field-set" });
export const fieldLegendNode = (): Node => el("legend", { class: "ui-field-legend" });
