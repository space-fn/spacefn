import { el, iconNode, type Node } from "../../core/node.ts";

export interface MenuOptions {
	readonly id: string;
	readonly label?: string;
}

/**
 * A menu of actions in a native popover: Escape and a click outside close it.
 * Its trigger carries `openMenu(id)`. On a Datastar page, `defineUi()` moves
 * through the items with the arrow keys; a Page uses `Ui.menu`, on `effect/ui/kit`.
 */
export const dropdownNode = (o: MenuOptions): Node =>
	el("div", { class: "ui-menu", id: o.id, popover: "auto", role: "menu", "aria-label": o.label });

/** A button's attributes that open menu `id`. */
export const openMenu = (id: string) => ({ popovertarget: id, "aria-haspopup": "menu" }) as const;

export interface MenuItemOptions {
	/** A link item; a button otherwise. */
	readonly href?: string;
	readonly variant?: "default" | "destructive";
	readonly disabled?: boolean;
	/** A checkbox item, checked or not, which leaves the menu open when picked. */
	readonly checked?: boolean;
}

export const menuItemNode = (o: MenuItemOptions = {}): Node =>
	el(o.href !== undefined ? "a" : "button", {
		class: "ui-menu-item",
		role: o.checked === undefined ? "menuitem" : "menuitemcheckbox",
		"aria-checked": o.checked === undefined ? undefined : String(o.checked),
		href: o.href,
		type: o.href === undefined ? "button" : undefined,
		tabindex: "-1",
		"data-variant": o.variant === "destructive" ? "destructive" : undefined,
		"aria-disabled": o.disabled ? "true" : undefined,
	});
export const menuLabelNode = (): Node =>
	el("div", { class: "ui-menu-label", role: "presentation" });
export const menuSeparatorNode = (): Node =>
	el("div", { class: "ui-menu-separator", role: "separator" });
/** A shortcut at an item's end, such as ⌘S. */
export const menuShortcutNode = (): Node => el("span", { class: "ui-menu-shortcut" });
/** The check on a checked item. */
export const menuCheckNode = (): Node => iconNode("check", { class: "ui-menu-check" });

/** A bar of menus, each a trigger carrying `openMenu(id)`. */
export const menubarNode = (o: { readonly label?: string } = {}): Node =>
	el("div", { class: "ui-menubar", role: "menubar", "aria-label": o.label });
