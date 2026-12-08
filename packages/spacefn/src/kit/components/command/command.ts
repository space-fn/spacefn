import { el, iconNode, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";

export interface CommandItem {
	readonly label: string;
	/** Where it goes; a link item. */
	readonly href?: string;
	/** More words it's found by. */
	readonly keywords?: ReadonlyArray<string>;
	readonly icon?: string;
	readonly shortcut?: string;
}

export interface CommandGroup {
	readonly label?: string;
	readonly items: ReadonlyArray<CommandItem>;
}

export interface CommandOptions {
	readonly id: string;
	readonly placeholder?: string;
	readonly groups: ReadonlyArray<CommandGroup>;
	/** Shown when nothing matches. */
	readonly empty?: string;
}

const words = (item: CommandItem) => [item.label, ...(item.keywords ?? [])].join(" ").toLowerCase();

/** One item of a command list. `active` marks the highlighted one. */
export const commandItemNode = (item: CommandItem, id: string, active = false): Node =>
	el(
		item.href !== undefined ? "a" : "div",
		{
			class: "ui-command-item",
			role: "option",
			id,
			href: item.href,
			"aria-selected": active ? "true" : "false",
			"data-value": words(item),
		},
		item.icon !== undefined && iconNode(item.icon),
		item.label,
		item.shortcut !== undefined && el("span", { class: "ui-menu-shortcut" }, item.shortcut),
	);

/** The search box and list of a command palette, without its dialog. */
export const commandPanelNode = (
	o: Omit<CommandOptions, "id"> & {
		readonly id: string;
		readonly query?: string;
		readonly active?: number;
	},
): Node => {
	let index = 0;
	return el(
		"div",
		{ class: "ui-command" },
		el(
			"div",
			{ class: "ui-command-search" },
			iconNode("search"),
			el("input", {
				class: "ui-command-input",
				type: "search",
				role: "combobox",
				"aria-expanded": "true",
				"aria-controls": `${o.id}-list`,
				"aria-autocomplete": "list",
				autocomplete: "off",
				placeholder: o.placeholder ?? kitText("search.placeholder"),
				value: o.query,
			}),
		),
		el(
			"div",
			{ class: "ui-command-list", id: `${o.id}-list`, role: "listbox" },
			o.groups.map((group) =>
				el(
					"div",
					{ class: "ui-command-group", role: "group", "aria-label": group.label },
					group.label !== undefined &&
						el("div", { class: "ui-command-group-label", "aria-hidden": "true" }, group.label),
					group.items.map((item) => {
						const at = index++;
						return commandItemNode(item, `${o.id}-item-${at}`, at === (o.active ?? 0));
					}),
				),
			),
			el("p", { class: "ui-command-empty" }, o.empty ?? kitText("results.none")),
		),
	);
};

/**
 * A command palette in a dialog: a search box over a list of links. Open it
 * with `openDialog(id)`. On a Datastar page, `defineUi()` filters the list and
 * moves through it with the arrow keys; `Ui.Shell.view` draws a Page's.
 */
export const commandNode = (o: CommandOptions): Node =>
	el(
		"dialog",
		{
			class: "ui-dialog ui-command-dialog",
			id: o.id,
			closedby: "any",
			"aria-label": o.placeholder ?? kitText("search.label"),
		},
		commandPanelNode(o),
	);
