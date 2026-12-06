import { el, iconNode, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";

export interface ComboboxItem {
	readonly value: string;
	readonly label: string;
}

export interface ComboboxOptions {
	readonly id: string;
	readonly items: ReadonlyArray<ComboboxItem>;
	/** Sends the picked item's value with a form. */
	readonly name?: string;
	/** The picked item's value. */
	readonly value?: string;
	readonly label?: string;
	readonly placeholder?: string;
	/** Shown when nothing matches what's typed; "No results." by default. */
	readonly empty?: string;
}

/**
 * A field that filters a list as you type, to pick one item from it, for a
 * Datastar page: `defineUi()` filters, moves with the arrow keys and picks on
 * Enter or a click, then fires `change` on the hidden input that holds the value.
 * A Page uses `Ui.combobox`, on `effect/ui/kit`.
 */
export const comboboxNode = (o: ComboboxOptions): Node => {
	const picked = o.items.find((item) => item.value === o.value);
	return el(
		"div",
		{ class: "ui-combobox" },
		el(
			"div",
			{ class: "ui-input-group", role: "group" },
			el("input", {
				class: "ui-input-group-control",
				type: "text",
				id: o.id,
				value: picked?.label,
				placeholder: o.placeholder,
				role: "combobox",
				autocomplete: "off",
				"aria-autocomplete": "list",
				"aria-expanded": "false",
				"aria-controls": `${o.id}-list`,
				"aria-label": o.label,
			}),
			el(
				"button",
				{
					type: "button",
					class: "ui-input-group-button",
					tabindex: "-1",
					"aria-label": kitText("combobox.showOptions"),
				},
				iconNode("chevrons-up-down"),
			),
		),
		el("input", { type: "hidden", name: o.name, value: o.value ?? "" }),
		el(
			"div",
			{ class: "ui-menu ui-combobox-popup", popover: "manual" },
			el("div", { class: "ui-combobox-empty", hidden: true }, o.empty ?? kitText("results.none")),
			el(
				"div",
				{ class: "ui-combobox-list", id: `${o.id}-list`, role: "listbox", "aria-label": o.label },
				...o.items.map((item, i) =>
					el(
						"div",
						{
							class: "ui-menu-item",
							id: `${o.id}-option-${i}`,
							role: "option",
							"data-value": item.value,
							"aria-selected": item === picked ? "true" : "false",
						},
						item.label,
						iconNode("check", { class: "ui-menu-check" }),
					),
				),
			),
		),
	);
};
