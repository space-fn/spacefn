import { el, iconNode, slot, type Child, type Node } from "../../core/node.ts";

export interface SwitcherItem {
	readonly value: string;
	readonly label: string;
	/** A second line, such as the plan: `Pro · 12 members`. */
	readonly description?: string;
	/** Initials or a short mark drawn in the square before the label; the label's first letter by default. */
	readonly mark?: string;
	/** Goes there when picked, as a link. */
	readonly href?: string;
	readonly disabled?: boolean;
}

export interface SwitcherOptions {
	readonly id: string;
	readonly items: ReadonlyArray<SwitcherItem>;
	/** The picked item's value, the first's by default. */
	readonly value?: string;
	/** Names the hidden input that carries the picked value in a form. */
	readonly name?: string;
	/** What's switched, for screen readers and the menu's heading: `Workspace`. */
	readonly label?: string;
	/** At the menu's end, under a line: such as a button to create a team. */
	readonly footer?: unknown;
}

const markOf = (item: SwitcherItem) =>
	el(
		"span",
		{ class: "ui-switcher-mark", "aria-hidden": "true" },
		item.mark ?? item.label.slice(0, 1).toUpperCase(),
	);

/** The input that carries the picked value; a Page draws its own to see changes. */
export const switcherInputNode = (o: Pick<SwitcherOptions, "name" | "value" | "items">): Node =>
	el("input", {
		type: "hidden",
		class: "ui-switcher-input",
		name: o.name,
		value: o.value ?? o.items[0]?.value ?? "",
	});

/**
 * A workspace or team switcher: a button showing the one in use that opens
 * the Kit's own menu of the others. Picking one marks it, shows it on the
 * button and sets the hidden input, which fires `input` and `change`; an
 * item with `href` goes there too.
 */
export const switcherNode = (o: SwitcherOptions, input: Child = switcherInputNode(o)): Node => {
	const picked = o.items.find((item) => item.value === o.value) ?? o.items[0];
	const menu = `${o.id}-menu`;
	return el(
		"div",
		{ class: "ui-switcher", id: o.id },
		input,
		el(
			"button",
			{
				class: "ui-switcher-trigger",
				type: "button",
				popovertarget: menu,
				"aria-haspopup": "menu",
				"aria-label": o.label,
			},
			picked && markOf(picked),
			el(
				"span",
				{ class: "ui-switcher-text" },
				el("span", { class: "ui-switcher-label" }, picked?.label ?? ""),
				picked?.description !== undefined &&
					el("span", { class: "ui-switcher-description" }, picked.description),
			),
			iconNode("chevrons-up-down", { class: "ui-switcher-chevron" }),
		),
		el(
			"div",
			{
				class: "ui-menu ui-switcher-menu",
				id: menu,
				popover: "auto",
				role: "menu",
				"aria-label": o.label,
			},
			o.label !== undefined && el("div", { class: "ui-menu-label", role: "presentation" }, o.label),
			o.items.map((item) =>
				el(
					item.href !== undefined ? "a" : "button",
					{
						class: "ui-menu-item ui-switcher-item",
						role: "menuitemradio",
						"aria-checked": item === picked ? "true" : "false",
						"data-value": item.value,
						"data-description": item.description,
						href: item.href,
						type: item.href === undefined ? "button" : undefined,
						tabindex: "-1",
						"aria-disabled": item.disabled ? "true" : undefined,
					},
					markOf(item),
					el("span", { class: "ui-switcher-item-label" }, item.label),
					iconNode("check", { class: "ui-menu-check" }),
				),
			),
			o.footer !== undefined && [
				el("div", { class: "ui-menu-separator", role: "separator" }),
				el("div", { class: "ui-switcher-footer" }, slot(o.footer)),
			],
		),
	);
};
