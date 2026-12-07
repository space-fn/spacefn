import { el, variant, type Node } from "../../core/node.ts";

export interface ToggleOptions {
	readonly pressed?: boolean;
	readonly variant?: "default" | "outline";
	readonly size?: "default" | "sm" | "lg";
}

/**
 * A button that stays on or off, by `aria-pressed`. A Page sets `pressed` from its
 * Model; on a Datastar page, `defineUi()` flips it on click.
 */
export const toggleNode = (o: ToggleOptions = {}): Node =>
	el("button", {
		class: "ui-toggle",
		type: "button",
		"aria-pressed": o.pressed ? "true" : "false",
		"data-variant": variant(o.variant),
		"data-size": variant(o.size),
	});
