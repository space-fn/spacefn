import { polyfills } from "./client/polyfills.ts";
/**
 * `spacefn/ui/client`: the browser script for pages drawn with
 * `spacefn/ui/html`. Call `defineUi()` once from the page's script: it loads
 * any polyfill the browser needs and handles the Kit's behaviour through a
 * few listeners on the document, so markup Datastar morphs in works too. It
 * imports neither spacefn nor effect.
 *
 * ```ts
 * import { defineUi } from "spacefn/ui/client";
 * defineUi();
 * ```
 */
import {
	onCommandInput,
	onCommandKey,
	onCommandShortcut,
} from "./components/command/command.client.ts";
import { onContextMenu } from "./components/context-menu/context-menu.client.ts";
import { onMenuKey, onMenuPick, onMenuToggle } from "./components/menu/menu.client.ts";
import { onTabClick, onTabKey } from "./components/tabs/tabs.client.ts";
import { onThemeToggle, syncThemeToggles } from "./components/theme-toggle/theme-toggle.client.ts";
import { onToastClose, showServerToasts } from "./components/toast/toast.client.ts";
import { onToggleClick } from "./components/toggle/toggle.client.ts";

export { polyfills } from "./client/polyfills.ts";
export { openContextMenu } from "./components/context-menu/context-menu.client.ts";
export { applyScheme, type Scheme } from "./components/theme-toggle/theme-toggle.client.ts";
export { toast, type ToastInput } from "./components/toast/toast.client.ts";

let defined = false;

/** Starts the Kit's behaviour on this page. Calling it again does nothing. */
export const defineUi = async (): Promise<void> => {
	if (defined) return;
	defined = true;
	document.addEventListener("click", (event) => {
		// The first handler that claims the event stops the rest.
		for (const handle of [onThemeToggle, onToastClose, onToggleClick, onTabClick, onMenuPick])
			if (handle(event)) return;
	});
	document.addEventListener("keydown", (event) => {
		for (const handle of [onCommandShortcut, onCommandKey, onMenuKey, onTabKey])
			if (handle(event)) return;
	});
	document.addEventListener("input", onCommandInput);
	document.addEventListener("contextmenu", onContextMenu);
	// `toggle` doesn't bubble: listen while it's captured.
	document.addEventListener("toggle", onMenuToggle, true);
	syncThemeToggles();
	await polyfills();
	showServerToasts();
};
