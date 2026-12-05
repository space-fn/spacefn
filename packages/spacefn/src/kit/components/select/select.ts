import { el, type Node } from "../../core/node.ts";

export interface SelectOption {
	readonly value: string;
	readonly label: string;
	readonly disabled?: boolean;
}

export interface SelectOptions {
	readonly name?: string;
	readonly id?: string;
	readonly options: ReadonlyArray<SelectOption>;
	readonly value?: string;
	/** An empty first option, such as "Choose a plan". */
	readonly placeholder?: string | undefined;
	readonly required?: boolean;
	readonly invalid?: boolean;
	/** A search field atop its list; on from ten options by default. */
	readonly searchable?: boolean | undefined;
}

/**
 * A `<select>` that keeps the value, styled by the Kit; `defineUi()` (or a Page's
 * browser entry) opens the Kit's own list in place of the browser's picker: with a
 * search field from ten options, and drawing only the rows in view from 150.
 */
export const selectNode = (o: SelectOptions): Node =>
	el(
		"select",
		{
			class: "ui-select",
			name: o.name,
			id: o.id,
			required: o.required,
			"aria-invalid": o.invalid ? "true" : undefined,
			"data-searchable": o.searchable === undefined ? undefined : String(o.searchable),
		},
		o.placeholder !== undefined &&
			el("option", { value: "", selected: o.value === undefined || o.value === "" }, o.placeholder),
		o.options.map((option) =>
			el(
				"option",
				{ value: option.value, selected: option.value === o.value, disabled: option.disabled },
				option.label,
			),
		),
	);
