import { el, type Node } from "../../core/node.ts";

export interface CheckboxOptions {
	readonly name?: string;
	readonly id?: string;
	readonly value?: string;
	readonly checked?: boolean;
	readonly required?: boolean;
}

/** A native checkbox. */
export const checkboxNode = (o: CheckboxOptions = {}): Node =>
	el("input", {
		class: "ui-checkbox",
		type: "checkbox",
		name: o.name,
		id: o.id,
		value: o.value,
		checked: o.checked,
		required: o.required,
	});

/** A native checkbox drawn as a switch. */
export const switchNode = (o: CheckboxOptions = {}): Node =>
	el("input", {
		class: "ui-switch",
		type: "checkbox",
		role: "switch",
		name: o.name,
		id: o.id,
		value: o.value,
		checked: o.checked,
		required: o.required,
	});

export interface RadioGroupOptions {
	readonly name: string;
	readonly options: ReadonlyArray<{
		readonly value: string;
		readonly label: string;
		readonly disabled?: boolean;
	}>;
	readonly value?: string;
	readonly label?: string;
	readonly required?: boolean;
}

/** Native radios, one per option, each in its label. */
export const radioGroupNode = (o: RadioGroupOptions): Node =>
	el(
		"div",
		{ class: "ui-radio-group", role: "radiogroup", "aria-label": o.label },
		o.options.map((option) =>
			el(
				"label",
				{ class: "ui-radio-group-item" },
				el("input", {
					class: "ui-radio",
					type: "radio",
					name: o.name,
					value: option.value,
					checked: option.value === o.value,
					disabled: option.disabled,
					required: o.required,
				}),
				option.label,
			),
		),
	);
