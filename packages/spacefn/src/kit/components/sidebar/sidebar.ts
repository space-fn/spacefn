import { el, iconNode, slot, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";

export interface SidebarOptions {
	readonly id: string;
	readonly label?: string;
}

/**
 * The App's navigation down the side. On a wide screen it stays in place; on
 * a phone it's a native popover that `sidebarTrigger` opens and Escape closes.
 */
export const sidebarNode = (o: SidebarOptions): Node =>
	el("nav", {
		class: "ui-sidebar",
		id: o.id,
		popover: "auto",
		"aria-label": o.label ?? kitText("nav.main"),
	});
export const sidebarHeaderNode = (): Node => el("div", { class: "ui-sidebar-header" });
export const sidebarContentNode = (): Node => el("div", { class: "ui-sidebar-content" });
export const sidebarFooterNode = (): Node => el("div", { class: "ui-sidebar-footer" });
export const sidebarGroupNode = (o: { readonly label?: string } = {}): Node =>
	el(
		"div",
		{ class: "ui-sidebar-group", role: "group", "aria-label": o.label },
		o.label !== undefined &&
			el("div", { class: "ui-sidebar-group-label", "aria-hidden": "true" }, o.label),
	);
export const sidebarMenuNode = (): Node => el("ul", { class: "ui-sidebar-menu" });

export interface SidebarLinkOptions {
	readonly href: string;
	readonly label: string;
	readonly icon?: string;
	/** The current Page. */
	readonly current?: boolean;
	/** A count or badge at the end. */
	readonly badge?: string;
}

/** One link of the sidebar menu, in its `<li>`. */
export const sidebarLinkNode = (o: SidebarLinkOptions): Node =>
	el(
		"li",
		{ class: "ui-sidebar-menu-item" },
		el(
			"a",
			{ class: "ui-sidebar-link", href: o.href, "aria-current": o.current ? "page" : undefined },
			o.icon !== undefined && iconNode(o.icon),
			el("span", {}, o.label),
			o.badge !== undefined && el("span", { class: "ui-sidebar-badge" }, o.badge),
		),
	);

/** The button that opens the sidebar on a phone. */
export const sidebarTriggerNode = (o: { readonly sidebar: string }): Node =>
	el(
		"button",
		{
			class: "ui-button ui-sidebar-trigger",
			type: "button",
			"data-variant": "ghost",
			"data-size": "icon",
			popovertarget: o.sidebar,
			"aria-label": kitText("nav.open"),
		},
		iconNode("panel-left"),
	);

export interface RailItem {
	readonly href: string;
	readonly label: string;
	readonly icon: string;
	readonly current?: boolean;
}

export interface RailOptions {
	readonly items: ReadonlyArray<RailItem>;
	readonly label?: string;
	/**
	 * At the rail's foot on a wide screen and its end on a phone: such as the
	 * signed-in user's avatar, opening their account menu.
	 */
	readonly footer?: unknown;
}

/** A narrow bar of icon links, each labelled under its icon. */
export const railNode = (o: RailOptions): Node =>
	el(
		"nav",
		{ class: "ui-rail", "aria-label": o.label ?? kitText("nav.main") },
		el(
			"ul",
			{},
			o.items.map((item) =>
				el(
					"li",
					{},
					el(
						"a",
						{
							class: "ui-rail-item",
							href: item.href,
							"aria-current": item.current ? "page" : undefined,
						},
						iconNode(item.icon),
						el("span", {}, item.label),
					),
				),
			),
		),
		o.footer != null && el("div", { class: "ui-rail-footer" }, slot(o.footer)),
	);
