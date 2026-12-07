import { el, iconNode, variant, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";

export interface DialogOptions {
	readonly id: string;
	readonly title?: string;
	readonly description?: string;
	/**
	 * How it may close besides its own buttons: `"any"` (also a click outside,
	 * the default), `"closerequest"` (Escape only, for forms) or `"none"`.
	 */
	readonly closedby?: "any" | "closerequest" | "none";
	readonly size?: "default" | "sm" | "lg";
}

/** A modal's title, description and the attributes naming it by them. */
export const modalLabels = (o: {
	readonly id: string;
	readonly title?: string;
	readonly description?: string;
}) => ({
	labels: {
		"aria-labelledby": o.title !== undefined ? `${o.id}-title` : undefined,
		"aria-describedby": o.description !== undefined ? `${o.id}-description` : undefined,
	},
	header:
		(o.title !== undefined || o.description !== undefined) &&
		el(
			"div",
			{ class: "ui-dialog-header" },
			o.title !== undefined && el("h2", { class: "ui-dialog-title", id: `${o.id}-title` }, o.title),
			o.description !== undefined &&
				el("p", { class: "ui-dialog-description", id: `${o.id}-description` }, o.description),
		),
});

/** The X button that closes modal `id`. */
export const closeButtonNode = (id: string): Node =>
	el(
		"button",
		{
			class: "ui-dialog-close",
			type: "button",
			commandfor: id,
			command: "close",
			"aria-label": kitText("dialog.close"),
		},
		iconNode("x"),
	);

/**
 * A modal dialog, the native `<dialog>`: the browser keeps focus inside, closes
 * it on Escape and puts focus back. Open it with a button carrying
 * `openDialog(id)`; the body goes in its children, the buttons in `dialogFooter`.
 */
export const dialogNode = (o: DialogOptions): Node => {
	const { labels, header } = modalLabels(o);
	return el(
		"dialog",
		{
			class: "ui-dialog",
			id: o.id,
			closedby: o.closedby ?? "any",
			"data-size": variant(o.size),
			...labels,
		},
		header,
		closeButtonNode(o.id),
	);
};

export interface AlertDialogOptions {
	readonly id: string;
	readonly title: string;
	readonly description?: string;
	readonly size?: "default" | "sm";
}

/**
 * A dialog that asks to confirm an action: no X, and neither Escape nor a click
 * outside closes it, so one of its own buttons must. Put them, each carrying
 * `closeDialog(id)`, in `dialogFooter`.
 */
export const alertDialogNode = (o: AlertDialogOptions): Node => {
	const { labels, header } = modalLabels(o);
	return el(
		"dialog",
		{
			class: "ui-dialog",
			id: o.id,
			role: "alertdialog",
			closedby: "none",
			"data-size": variant(o.size),
			...labels,
		},
		header,
	);
};

/** The dialog's buttons, at its end. */
export const dialogFooterNode = (): Node => el("div", { class: "ui-dialog-footer" });

/** A button's attributes that open dialog `id`, by invoker commands. */
export const openDialog = (id: string) => ({ commandfor: id, command: "show-modal" }) as const;
/** A button's attributes that close dialog `id`. */
export const closeDialog = (id: string) => ({ commandfor: id, command: "close" }) as const;
