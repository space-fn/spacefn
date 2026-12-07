import { type Child, el, iconNode, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";

/** What the password, search and number fields share. */
export interface ControlOptions {
	readonly name?: string;
	readonly id?: string;
	readonly value?: string;
	readonly placeholder?: string;
	readonly required?: boolean;
	readonly disabled?: boolean;
	readonly invalid?: boolean;
	/** The input's accessible name, when no `<label>` points at it. */
	readonly label?: string;
}

const control = (o: ControlOptions, attrs: Record<string, string | number | boolean | undefined>) =>
	el("input", {
		class: "ui-input-group-control",
		...attrs,
		name: o.name,
		id: o.id,
		value: o.value,
		placeholder: o.placeholder,
		required: o.required,
		disabled: o.disabled,
		"aria-invalid": o.invalid ? "true" : undefined,
		"aria-label": o.label,
	});

const button = (attrs: Record<string, string>, ...icons: ReadonlyArray<string>) =>
	el(
		"button",
		{ type: "button", ...attrs, class: `ui-input-group-button ${attrs.class}` },
		...icons.map((name) => iconNode(name)),
	);

export interface PasswordOptions extends ControlOptions {
	/** `new-password` on a sign-up or change form; `current-password` by default. */
	readonly autocomplete?: "current-password" | "new-password";
}

export const passwordInputNode = (o: PasswordOptions = {}): Node =>
	control(o, { type: "password", autocomplete: o.autocomplete ?? "current-password" });

/**
 * A password with a button that shows and hides it. `defineGestures` turns
 * the input's type; the button is pressed while the password shows.
 */
export const passwordNode = (o: PasswordOptions = {}, input: Child = passwordInputNode(o)): Node =>
	el(
		"div",
		{ class: "ui-input-group ui-password", role: "group" },
		input,
		button(
			{
				class: "ui-password-toggle",
				"aria-label": kitText("password.show"),
				"aria-pressed": "false",
			},
			"eye",
			"eye-off",
		),
	);

export type SearchOptions = ControlOptions;

export const searchInputNode = (o: SearchOptions = {}): Node =>
	control(
		{ ...o, placeholder: o.placeholder ?? kitText("search.placeholder") },
		{ type: "search", autocomplete: "off" },
	);

/**
 * A search field: an icon, the input and a button that clears it, shown
 * while there's text. Clearing fires `input` and `change`, as typing does.
 */
export const searchNode = (o: SearchOptions = {}, input: Child = searchInputNode(o)): Node =>
	el(
		"div",
		{ class: "ui-input-group ui-search", role: "group" },
		el("div", { class: "ui-input-group-addon" }, iconNode("search")),
		input,
		button({ class: "ui-search-clear", "aria-label": kitText("search.clear") }, "x"),
	);

export interface NumberFieldOptions extends ControlOptions {
	readonly min?: number;
	readonly max?: number;
	/** How much each press or arrow key moves it, 1 by default. */
	readonly step?: number;
}

export const numberInputNode = (o: NumberFieldOptions = {}): Node =>
	control(o, {
		type: "number",
		inputmode: o.step !== undefined && !Number.isInteger(o.step) ? "decimal" : "numeric",
		min: o.min,
		max: o.max,
		step: o.step,
	});

/**
 * A number between a minus and a plus button. The input steps with the arrow
 * keys as any number input does; `defineGestures` steps it on a press, firing
 * `input` and `change`. The buttons are left out of the tab order.
 */
export const numberFieldNode = (
	o: NumberFieldOptions = {},
	input: Child = numberInputNode(o),
): Node =>
	el(
		"div",
		{ class: "ui-input-group ui-number-field", role: "group" },
		button(
			{
				class: "ui-number-step",
				"data-step": "down",
				"aria-label": kitText("number.decrease"),
				tabindex: "-1",
			},
			"minus",
		),
		input,
		button(
			{
				class: "ui-number-step",
				"data-step": "up",
				"aria-label": kitText("number.increase"),
				tabindex: "-1",
			},
			"plus",
		),
	);
