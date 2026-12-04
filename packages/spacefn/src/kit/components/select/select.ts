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
}

/** A native `<select>`, drawn as a customizable select where the browser has `appearance: base-select`. */
export const selectNode = (o: SelectOptions): Node =>
	el(
		"select",
		{
			class: "ui-select",
			name: o.name,
			id: o.id,
			required: o.required,
			"aria-invalid": o.invalid ? "true" : undefined,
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
