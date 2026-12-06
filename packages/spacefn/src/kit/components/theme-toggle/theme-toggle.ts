import { el, iconNode, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";
import { SCHEME_KEY, type Scheme } from "./theme-toggle.client.ts";

export { applyScheme, nextScheme, SCHEME_KEY, type Scheme } from "./theme-toggle.client.ts";

/**
 * A button that pins the scheme: system, then light, then dark. It writes
 * `<meta name="color-scheme">` and remembers the choice in `localStorage`;
 * `themeScript()` in the head applies it before the first paint.
 */
export const themeToggleNode = (o: { readonly scheme?: Scheme } = {}): Node =>
	el(
		"button",
		{
			class: "ui-button ui-theme-toggle",
			type: "button",
			"data-variant": "ghost",
			"data-size": "icon",
			"data-scheme": o.scheme ?? "system",
			"aria-label": kitText("theme.label"),
		},
		iconNode("sun", { class: "ui-theme-toggle-light" }),
		iconNode("moon", { class: "ui-theme-toggle-dark" }),
		iconNode("sun-moon", { class: "ui-theme-toggle-system" }),
	);

/**
 * A tiny inline script for the `<head>` that pins the remembered scheme before
 * the page paints, so a dark choice doesn't flash light.
 */
export const themeScript = (): string =>
	`try{var s=localStorage.getItem(${JSON.stringify(SCHEME_KEY)});if(s){var m=document.createElement("meta");m.name="color-scheme";m.content=s;document.head.append(m)}}catch(e){}`;
