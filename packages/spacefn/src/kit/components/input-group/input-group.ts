import { el, type Node } from "../../core/node.ts";

/** An input with icons, text or buttons inside its border. Put `inputGroupAddon`s and an input in it. */
export const inputGroupNode = (): Node => el("div", { class: "ui-input-group", role: "group" });

export interface InputGroupAddonOptions {
	readonly align?: "inline-start" | "inline-end";
}

export const inputGroupAddonNode = (o: InputGroupAddonOptions = {}): Node =>
	el("div", {
		class: "ui-input-group-addon",
		"data-align": o.align === "inline-end" ? "inline-end" : undefined,
	});
