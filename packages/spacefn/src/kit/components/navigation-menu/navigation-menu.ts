import { el, iconNode, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";

export interface NavigationLink {
	readonly href: string;
	readonly label: string;
	readonly description?: string;
}

export interface NavigationEntry {
	readonly label: string;
	/** A plain link. */
	readonly href?: string;
	/** Links shown in a panel under the entry instead. */
	readonly links?: ReadonlyArray<NavigationLink>;
}

/**
 * A site's top navigation: links, and entries that open a panel of links on
 * hover, focus or click (native popovers, `interestfor` for hover).
 */
export const navigationMenuNode = (o: {
	readonly id: string;
	readonly items: ReadonlyArray<NavigationEntry>;
	readonly label?: string;
}): Node =>
	el(
		"nav",
		{ class: "ui-navigation-menu", "aria-label": o.label ?? kitText("nav.main") },
		el(
			"ul",
			{ class: "ui-navigation-menu-list" },
			o.items.map((item, index) => {
				const panel = `${o.id}-${index}`;
				return el(
					"li",
					{},
					item.links === undefined
						? el("a", { class: "ui-navigation-menu-trigger", href: item.href ?? "#" }, item.label)
						: [
								el(
									"button",
									{
										class: "ui-navigation-menu-trigger",
										type: "button",
										popovertarget: panel,
										interestfor: panel,
									},
									item.label,
									iconNode("chevron-down"),
								),
								el(
									"div",
									{ class: "ui-navigation-menu-content", id: panel, popover: "auto" },
									el(
										"ul",
										{},
										item.links.map((link) =>
											el(
												"li",
												{},
												el(
													"a",
													{ class: "ui-navigation-menu-link", href: link.href },
													el("span", { class: "ui-navigation-menu-link-title" }, link.label),
													link.description !== undefined && el("span", {}, link.description),
												),
											),
										),
									),
								),
							],
				);
			}),
		),
	);
