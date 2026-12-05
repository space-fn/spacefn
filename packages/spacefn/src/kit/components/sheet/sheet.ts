import { el, type Node } from "../../core/node.ts";
import { closeButtonNode, modalLabels } from "../dialog/dialog.ts";

export interface SheetOptions {
	readonly id: string;
	readonly title?: string;
	readonly description?: string;
	/** The edge it slides in from. Default `"right"`. */
	readonly side?: "right" | "left" | "top" | "bottom";
	/** As a dialog's: `"any"` (the default), `"closerequest"` or `"none"`. */
	readonly closedby?: "any" | "closerequest" | "none";
}

/**
 * A panel that slides in from an edge of the screen: a native `<dialog>`, opened
 * by a button carrying `openDialog(id)`, like a dialog. Its body goes in its
 * children, its buttons in `dialogFooter`, which sits at its end.
 */
export const sheetNode = (o: SheetOptions): Node => {
	const { labels, header } = modalLabels(o);
	return el(
		"dialog",
		{
			class: "ui-sheet",
			id: o.id,
			closedby: o.closedby ?? "any",
			"data-side": o.side ?? "right",
			...labels,
		},
		header,
		closeButtonNode(o.id),
	);
};

export interface DrawerOptions {
	readonly id: string;
	readonly title?: string;
	readonly description?: string;
}

/**
 * A sheet from the bottom edge with a handle, for phones. Escape, a click
 * outside, its own buttons or a drag down by its handle or header close it.
 */
export const drawerNode = (o: DrawerOptions): Node => {
	const { labels, header } = modalLabels(o);
	return el(
		"dialog",
		{
			class: "ui-sheet ui-drawer",
			id: o.id,
			closedby: "any",
			"data-side": "bottom",
			...labels,
		},
		el("div", { class: "ui-drawer-handle", "aria-hidden": "true" }),
		header,
	);
};
