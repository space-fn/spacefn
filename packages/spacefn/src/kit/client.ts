import { drawDiagrams } from "./client/diagrams.ts";
import { polyfills } from "./client/polyfills.ts";
import { onBannerDismiss } from "./components/banner/banner.client.ts";
import {
	defineCalendar,
	onCalendarPick,
	onDatePickerChange,
	onDatePickerInput,
	onDatePickerKey,
	onDatePickerToggle,
} from "./components/calendar/calendar.client.ts";
import { onChartLegendClick, onChartPointer } from "./components/chart/chart.client.ts";
/**
 * `spacefn/kit/client`: the browser script for pages drawn with
 * `spacefn/kit/html`. Call `defineUi()` once from the page's script: it loads
 * any polyfill the browser needs and handles the Kit's behaviour through a
 * few listeners on the document, so markup Datastar morphs in works too. It
 * imports neither spacefn nor effect.
 *
 * ```ts
 * import { defineUi } from "spacefn/kit/client";
 * defineUi();
 * ```
 */
import { onComposerKey } from "./components/chat/composer.client.ts";
import { followScrollers } from "./components/chat/scroller.client.ts";
import {
	onCheckboxGroupChange,
	syncCheckboxGroups,
} from "./components/checkbox/checkbox-group.client.ts";
import {
	onComboboxClick,
	onComboboxFocusOut,
	onComboboxInput,
	onComboboxKey,
	onComboboxMouseDown,
	onComboboxScroll,
} from "./components/combobox/combobox.client.ts";
import {
	onCommandInput,
	onCommandKey,
	onCommandShortcut,
} from "./components/command/command.client.ts";
import { onContextMenu } from "./components/context-menu/context-menu.client.ts";
import { onCopyClick } from "./components/copy-button/copy-button.client.ts";
import {
	onDateFieldBlur,
	onDateFieldKey,
	onDateFieldPointerDown,
	onTimeListKey,
	onTimeListToggle,
	onTimeOptionClick,
} from "./components/date-field/date-field.client.ts";
import {
	onDropzoneDrag,
	onDropzoneDragOver,
	onDropzoneDrop,
} from "./components/dropzone/dropzone.client.ts";
import { growTextareas } from "./components/field/textarea.client.ts";
import { onFieldButton } from "./components/input-group/input-group.client.ts";
import { onMenuKey, onMenuPick, onMenuToggle } from "./components/menu/menu.client.ts";
import { onNotificationClick } from "./components/notifications/notifications.client.ts";
import {
	onOtpFocus,
	onOtpInput,
	onOtpPointerDown,
	onOtpSelection,
} from "./components/otp/otp.client.ts";
import { refreshRelativeTimes } from "./components/relative-time/relative-time.client.ts";
import {
	onResizeFocus,
	onResizeKey,
	onResizePointerDown,
} from "./components/resizable/resizable.client.ts";
import {
	onSelectFocusOut,
	onSelectKey,
	onSelectMouseDown,
	onSelectPointerDown,
	onSelectReflow,
} from "./components/select/select.client.ts";
import { onDrawerPointerDown } from "./components/sheet/drawer.client.ts";
import {
	onSortableFocusOut,
	onSortableKey,
	onSortablePointerDown,
} from "./components/sortable/sortable.client.ts";
import { onSwitcherPick } from "./components/switcher/switcher.client.ts";
import { onTableSelect } from "./components/table/table.client.ts";
import { onTabClick, onTabKey } from "./components/tabs/tabs.client.ts";
import {
	onTagsClick,
	onTagsInput,
	onTagsKey,
	onTagsPointerDown,
} from "./components/tags-input/tags-input.client.ts";
import { onThemeToggle, syncThemeToggles } from "./components/theme-toggle/theme-toggle.client.ts";
import { onToastClose, showServerToasts } from "./components/toast/toast.client.ts";
import { onToggleClick } from "./components/toggle/toggle.client.ts";
import { onTreeFocusOut, onTreeKey, onTreePointerDown } from "./components/tree/tree.client.ts";

export { polyfills } from "./client/polyfills.ts";
export { openContextMenu } from "./components/context-menu/context-menu.client.ts";
export { applyScheme, type Scheme } from "./components/theme-toggle/theme-toggle.client.ts";
export { showToast, type ToastInput } from "./components/toast/toast.client.ts";

let defined = false;
let gestures = false;

/**
 * Lets a drawer be dragged down to close, a resizable handle move, a select
 * open the Kit's list, a textarea grow with its text, a one-time code's
 * boxes show what's typed, a date field's boxes take digits, a copy button copy, a chart show its tooltip and hide a series, a banner's dismiss button hide it, a switcher pick, relative times stay current, sortable lists, kanban cards and tree items move, a message scroller follow new messages, a composer send on Enter, a native menu's items take the arrow keys and Markdown's diagrams draw. `defineUi()`
 * calls it; a Page's generated browser entry calls it too, as these are the
 * behaviours a Page's Model can't hold. Calling it again does nothing.
 */
export const defineGestures = (): void => {
	if (gestures) return;
	gestures = true;
	document.addEventListener("pointerdown", (event) => {
		onDrawerPointerDown(event);
		onResizePointerDown(event);
		onSelectPointerDown(event);
		onOtpPointerDown(event);
		onTagsPointerDown(event);
		onDateFieldPointerDown(event);
		onChartPointer(event);
		onSortablePointerDown(event);
		onTreePointerDown(event);
	});
	document.addEventListener("pointermove", onChartPointer);
	document.addEventListener("pointerout", onChartPointer);
	// Before the field's own listeners, so they see only the characters a code takes.
	document.addEventListener("input", onOtpInput, true);
	document.addEventListener("selectionchange", onOtpSelection);
	document.addEventListener("focusin", onOtpFocus);
	document.addEventListener("focusout", onOtpFocus);
	document.addEventListener("mousedown", onSelectMouseDown);
	document.addEventListener("keydown", (event) => {
		onResizeKey(event);
		onSelectKey(event);
		onMenuKey(event);
		onDateFieldKey(event);
		onTimeListKey(event);
		onSortableKey(event);
		onTreeKey(event);
		onComposerKey(event);
	});
	document.addEventListener("click", onMenuPick);
	document.addEventListener("click", onFieldButton);
	document.addEventListener("click", onTimeOptionClick);
	document.addEventListener("click", onCopyClick);
	document.addEventListener("click", onChartLegendClick);
	document.addEventListener("click", onBannerDismiss);
	document.addEventListener("click", onSwitcherPick);
	document.addEventListener("focusout", onDateFieldBlur);
	document.addEventListener("focusout", onSortableFocusOut);
	document.addEventListener("focusout", onTreeFocusOut);
	for (const type of ["dragenter", "dragleave", "drop"] as const)
		document.addEventListener(type, onDropzoneDrag);
	// `toggle` doesn't bubble: listen while it's captured.
	document.addEventListener("toggle", onMenuToggle, true);
	document.addEventListener("toggle", onTimeListToggle, true);
	document.addEventListener("focusin", onResizeFocus);
	document.addEventListener("focusout", onSelectFocusOut);
	document.addEventListener("scroll", onSelectReflow, true);
	addEventListener("resize", onSelectReflow);
	growTextareas();
	followScrollers();
	drawDiagrams();
	refreshRelativeTimes();
	setInterval(refreshRelativeTimes, 60_000);
};

/** Starts the Kit's behaviour on this page. Calling it again does nothing. */
export const defineUi = async (): Promise<void> => {
	if (defined) return;
	defined = true;
	document.addEventListener("click", (event) => {
		// The first handler that claims the event stops the rest.
		for (const handle of [onThemeToggle, onToastClose, onToggleClick, onTabClick, onComboboxClick])
			if (handle(event)) return;
	});
	document.addEventListener("keydown", (event) => {
		onDatePickerKey(event);
		onTagsKey(event);
		for (const handle of [onCommandShortcut, onCommandKey, onComboboxKey, onTabKey])
			if (handle(event)) return;
	});
	document.addEventListener("input", (event) => {
		onCommandInput(event);
		onComboboxInput(event);
		onDatePickerInput(event);
		onTagsInput(event);
	});
	// Before the field's own listeners, so they see the date written back.
	document.addEventListener("change", onDatePickerChange, true);
	document.addEventListener("change", onTableSelect);
	document.addEventListener("change", onCheckboxGroupChange);
	document.addEventListener("click", onTagsClick);
	document.addEventListener("click", onNotificationClick);
	document.addEventListener("dragover", onDropzoneDragOver);
	document.addEventListener("drop", onDropzoneDrop);
	document.addEventListener("mousedown", onComboboxMouseDown);
	document.addEventListener("focusout", onComboboxFocusOut);
	// `scroll` doesn't bubble either.
	document.addEventListener("scroll", onComboboxScroll, true);
	document.addEventListener("calendarpick", onCalendarPick);
	defineCalendar();
	document.addEventListener("contextmenu", onContextMenu);
	defineGestures();
	// `toggle` doesn't bubble: listen while it's captured.
	document.addEventListener("toggle", onDatePickerToggle, true);
	syncThemeToggles();
	syncCheckboxGroups();
	await polyfills();
	showServerToasts();
};
