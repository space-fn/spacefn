import { type Child, el, iconNode, type Node } from "../../core/node.ts";

export interface TagsInputOptions {
	/** The name each value is sent under, one hidden field per value. */
	readonly name?: string;
	readonly id?: string;
	readonly value?: ReadonlyArray<string>;
	/** Text typed but not yet added. */
	readonly draft?: string;
	readonly placeholder?: string;
	/** Values offered as they type, in a `<datalist>`. */
	readonly suggestions?: ReadonlyArray<string>;
	/** Takes only the suggestions: a multi-select that's typed into. */
	readonly only?: boolean;
	readonly disabled?: boolean;
	readonly invalid?: boolean;
	/** The text field's accessible name, when no `<label>` points at it. */
	readonly label?: string;
}

const listId = (o: TagsInputOptions) =>
	o.suggestions?.length ? `${o.id ?? o.name ?? "tags"}-suggestions` : undefined;

/** The field tags are typed into; its own text is never sent. */
export const tagsTextNode = (o: TagsInputOptions = {}): Node =>
	el("input", {
		class: "ui-tags-input",
		type: "text",
		id: o.id,
		value: o.draft,
		list: listId(o),
		placeholder: o.placeholder,
		disabled: o.disabled,
		autocomplete: "off",
		enterkeyhint: "enter",
		"aria-invalid": o.invalid ? "true" : undefined,
		"aria-label": o.label,
	});

/** A tag's button that takes it out. */
export const tagRemoveNode = (value: string, disabled?: boolean): Node =>
	el(
		"button",
		{ type: "button", class: "ui-tag-remove", "aria-label": `Remove ${value}`, disabled },
		iconNode("x"),
	);

export const tagNode = (
	o: TagsInputOptions,
	value: string,
	remove: Child = tagRemoveNode(value, o.disabled),
): Node =>
	el(
		"span",
		{ class: "ui-tag", "data-value": value },
		el("span", { class: "ui-tag-label" }, value),
		remove,
		o.name === undefined ? undefined : el("input", { type: "hidden", name: o.name, value }),
	);

/**
 * Tags typed into one field: Enter or a comma adds what's typed, Backspace
 * in the empty field takes the last back, and each tag's × takes it out.
 * `suggestions` are offered as they type; with `only`, nothing else is taken.
 */
export const tagsInputNode = (
	o: TagsInputOptions = {},
	text: Child = tagsTextNode(o),
	remove: (value: string) => Child = (value) => tagRemoveNode(value, o.disabled),
): Node =>
	el(
		"div",
		{
			class: "ui-tags",
			role: "group",
			"data-name": o.name,
			"data-only": o.only ? "" : undefined,
			"data-disabled": o.disabled ? "" : undefined,
		},
		...(o.value ?? []).map((value) => tagNode(o, value, remove(value))),
		text,
		o.suggestions?.length
			? el("datalist", { id: listId(o) }, ...o.suggestions.map((value) => el("option", { value })))
			: undefined,
	);
