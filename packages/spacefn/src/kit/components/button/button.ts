import { cx, el, variant, type Node } from "../../core/node.ts";

export interface ButtonOptions {
	readonly variant?: "default" | "secondary" | "outline" | "ghost" | "destructive" | "link";
	readonly size?: "default" | "sm" | "lg" | "icon";
	/** `button` by default, so a button in a form doesn't submit it unless asked. */
	readonly type?: "button" | "submit" | "reset";
}

const look = (o: ButtonOptions) => ({
	class: "ui-button",
	"data-variant": variant(o.variant),
	"data-size": variant(o.size),
});

/** A button. */
export const buttonNode = (o: ButtonOptions = {}): Node =>
	el("button", { ...look(o), type: o.type ?? "button" });

export interface ButtonLinkOptions extends Omit<ButtonOptions, "type"> {
	readonly href: string;
}

/** A link that looks like a button. */
export const buttonLinkNode = (o: ButtonLinkOptions): Node => el("a", { ...look(o), href: o.href });

export interface ButtonGroupOptions {
	readonly orientation?: "horizontal" | "vertical";
}

/** Buttons joined into one control. */
export const buttonGroupNode = (o: ButtonGroupOptions = {}): Node =>
	el("div", {
		class: cx("ui-button-group"),
		role: "group",
		"data-orientation": o.orientation === "vertical" ? "vertical" : undefined,
	});
