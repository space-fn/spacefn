import { polyfills } from "./client/polyfills.ts";
import {
	defineCalendar,
	onCalendarPick,
	onDatePickerToggle,
} from "./components/calendar/calendar.client.ts";
import {
	onComboboxClick,
	onComboboxFocusOut,
	onComboboxInput,
	onComboboxKey,
	onComboboxMouseDown,
} from "./components/combobox/combobox.client.ts";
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
import {
	onResizeFocus,
	onResizeKey,
	onResizePointerDown,
} from "./components/resizable/resizable.client.ts";
import { onDrawerPointerDown } from "./components/sheet/drawer.client.ts";
import { onTabClick, onTabKey } from "./components/tabs/tabs.client.ts";
import { onThemeToggle, syncThemeToggles } from "./components/theme-toggle/theme-toggle.client.ts";
import { onToastClose, showServerToasts } from "./components/toast/toast.client.ts";
import { onToggleClick } from "./components/toggle/toggle.client.ts";

export { polyfills } from "./client/polyfills.ts";
export { openContextMenu } from "./components/context-menu/context-menu.client.ts";
export { applyScheme, type Scheme } from "./components/theme-toggle/theme-toggle.client.ts";
export { toast, type ToastInput } from "./components/toast/toast.client.ts";

let defined = false;
let gestures = false;

/**
 * Lets a drawer be dragged down to close and a resizable handle move. `defineUi()`
 * calls it; a Page's generated browser entry calls it too, as these are the
 * behaviours a Page's Model can't hold. Calling it again does nothing.
 */
export const defineGestures = (): void => {
	if (gestures) return;
	gestures = true;
	document.addEventListener("pointerdown", (event) => {
		onDrawerPointerDown(event);
		onResizePointerDown(event);
	});
	document.addEventListener("keydown", onResizeKey);
	document.addEventListener("focusin", onResizeFocus);
};

/** Starts the Kit's behaviour on this page. Calling it again does nothing. */
export const defineUi = async (): Promise<void> => {
	if (defined) return;
	defined = true;
	document.addEventListener("click", (event) => {
		// The first handler that claims the event stops the rest.
		for (const handle of [
			onThemeToggle,
			onToastClose,
			onToggleClick,
			onTabClick,
			onMenuPick,
			onComboboxClick,
		])
			if (handle(event)) return;
	});
	document.addEventListener("keydown", (event) => {
		for (const handle of [onCommandShortcut, onCommandKey, onComboboxKey, onMenuKey, onTabKey])
			if (handle(event)) return;
	});
	document.addEventListener("input", (event) => {
		onCommandInput(event);
		onComboboxInput(event);
	});
	document.addEventListener("mousedown", onComboboxMouseDown);
	document.addEventListener("focusout", onComboboxFocusOut);
	document.addEventListener("calendarpick", onCalendarPick);
	defineCalendar();
	document.addEventListener("contextmenu", onContextMenu);
	defineGestures();
	// `toggle` doesn't bubble: listen while it's captured.
	document.addEventListener("toggle", onMenuToggle, true);
	document.addEventListener("toggle", onDatePickerToggle, true);
	syncThemeToggles();
	await polyfills();
	showServerToasts();
};
