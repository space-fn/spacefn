import { el, type Node } from "../../core/node.ts";

export interface ContextMenuOptions {
	readonly id: string;
	readonly label?: string;
}

/**
 * A menu that opens at the pointer on a right-click in an area carrying
 * `contextMenuFor(id)`, for a Datastar page: `defineUi()` opens it. Its items
 * are a dropdown's: `menuItem`, `menuLabel`, `menuSeparator`. A Page uses
 * `Ui.contextMenu`, on `effect/ui/kit`.
 */
export const contextMenuNode = (o: ContextMenuOptions): Node =>
	el("div", {
		class: "ui-menu ui-context-menu",
		id: o.id,
		popover: "auto",
		role: "menu",
		"aria-label": o.label,
	});

/** An area's attributes that open context menu `id` on a right-click. */
export const contextMenuFor = (id: string) => ({ "data-context-menu": id }) as const;
