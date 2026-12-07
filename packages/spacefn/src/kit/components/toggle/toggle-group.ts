import { el, type Node } from "../../core/node.ts";

export interface ToggleGroupOptions {
	/** `"single"`: pressing one lets go of the others. Default `"multiple"`. */
	readonly type?: "single" | "multiple";
	readonly label?: string;
}

/**
 * A row of `toggle`s, joined. A Page sets each one's `pressed` from its Model; on
 * a Datastar page `defineUi()` flips them, one at a time in a `"single"` group.
 */
export const toggleGroupNode = (o: ToggleGroupOptions = {}): Node =>
	el("div", {
		class: "ui-toggle-group",
		role: "group",
		"data-type": o.type ?? "multiple",
		"aria-label": o.label,
	});
