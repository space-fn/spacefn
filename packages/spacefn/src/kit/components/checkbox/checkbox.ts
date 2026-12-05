import { type Child, el, type Node } from "../../core/node.ts";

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

export interface CheckboxGroupOption {
	readonly value: string;
	readonly label: string;
	readonly description?: string;
	readonly disabled?: boolean;
}

export interface CheckboxGroupOptions {
	/** Each picked box sends its value under this name. */
	readonly name: string;
	readonly options: ReadonlyArray<CheckboxGroupOption>;
	/** The picked values. */
	readonly value?: ReadonlyArray<string>;
	/** The group's legend. */
	readonly label?: string;
	/** A box above the others, with this label, that picks them all or none. */
	readonly all?: string;
	readonly orientation?: "vertical" | "horizontal";
}

/** Whether the group's enabled boxes are all, or only some, picked. */
export const checkboxGroupState = (o: CheckboxGroupOptions) => {
	const picked = new Set(o.value ?? []);
	const enabled = o.options.filter((option) => !option.disabled);
	const count = enabled.filter((option) => picked.has(option.value)).length;
	return {
		picked,
		all: count > 0 && count === enabled.length,
		some: count > 0 && count < enabled.length,
	};
};

export const checkboxGroupBoxNode = (o: CheckboxGroupOptions, option: CheckboxGroupOption): Node =>
	el("input", {
		class: "ui-checkbox",
		type: "checkbox",
		name: o.name,
		value: option.value,
		checked: checkboxGroupState(o).picked.has(option.value),
		disabled: option.disabled,
	});

/** The box that picks all or none. It has no name, so a form sends only the others. */
export const checkboxGroupAllNode = (o: CheckboxGroupOptions): Node => {
	const { all, some } = checkboxGroupState(o);
	return el("input", {
		class: "ui-checkbox ui-checkbox-group-all",
		type: "checkbox",
		checked: all,
		"data-mixed": some,
	});
};

/**
 * Checkboxes for picking several of a list, in a fieldset with its legend.
 * With `all`, a box above them picks all or none, and shows a dash while only
 * some are picked; `defineUi()` keeps it in step on a Datastar page.
 */
export const checkboxGroupNode = (
	o: CheckboxGroupOptions,
	box: (option: CheckboxGroupOption) => Child = (option) => checkboxGroupBoxNode(o, option),
	allBox: Child = checkboxGroupAllNode(o),
): Node =>
	el(
		"fieldset",
		{
			class: "ui-checkbox-group",
			"data-orientation": o.orientation === "horizontal" ? "horizontal" : undefined,
		},
		o.label ? el("legend", { class: "ui-checkbox-group-legend" }, o.label) : null,
		o.all
			? el("label", { class: "ui-checkbox-group-item ui-checkbox-group-parent" }, allBox, o.all)
			: null,
		el(
			"div",
			{ class: "ui-checkbox-group-items" },
			o.options.map((option) =>
				el(
					"label",
					{ class: "ui-checkbox-group-item" },
					box(option),
					option.description
						? el(
								"span",
								{ class: "ui-checkbox-group-text" },
								option.label,
								el("span", { class: "ui-checkbox-group-description" }, option.description),
							)
						: option.label,
				),
			),
		),
	);
