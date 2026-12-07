import { el, iconNode, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";

export interface CopyButtonOptions {
	/** The text it copies. */
	readonly value: string;
	/** Its name for screen readers, `Copy` by default. */
	readonly label?: string;
	readonly variant?: "ghost" | "outline";
	/** `icon` by default; `sm` with a label as children. */
	readonly size?: "icon" | "sm" | "default";
}

/**
 * A button that copies `value` to the clipboard and shows a tick for a
 * moment. Children, such as `Copy link`, go beside its icon. The Kit's
 * script, on a Page or from `defineUi()`, does the copying.
 */
export const copyButtonNode = (o: CopyButtonOptions): Node =>
	el(
		"button",
		{
			type: "button",
			class: "ui-button ui-copy-button",
			"data-variant": o.variant ?? "ghost",
			"data-size": o.size === "default" ? undefined : (o.size ?? "icon"),
			"data-copy": o.value,
			"aria-label": o.label ?? kitText("copy.copy"),
			"data-copied-label": kitText("copy.copied"),
		},
		iconNode("copy", { class: "ui-copy-idle" }),
		iconNode("check", { class: "ui-copy-done" }),
	);
