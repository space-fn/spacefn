import { el, iconNode, variant, type Node } from "../../core/node.ts";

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

/**
 * A modal dialog, the native `<dialog>`: the browser keeps focus inside, closes
 * it on Escape and puts focus back. Open it with a button carrying
 * `openDialog(id)`; the body goes in its children, the buttons in `dialogFooter`.
 */
export const dialogNode = (o: DialogOptions): Node =>
	el(
		"dialog",
		{
			class: "ui-dialog",
			id: o.id,
			closedby: o.closedby ?? "any",
			"data-size": variant(o.size),
			"aria-labelledby": o.title !== undefined ? `${o.id}-title` : undefined,
			"aria-describedby": o.description !== undefined ? `${o.id}-description` : undefined,
		},
		(o.title !== undefined || o.description !== undefined) &&
			el(
				"div",
				{ class: "ui-dialog-header" },
				o.title !== undefined &&
					el("h2", { class: "ui-dialog-title", id: `${o.id}-title` }, o.title),
				o.description !== undefined &&
					el("p", { class: "ui-dialog-description", id: `${o.id}-description` }, o.description),
			),
		el(
			"button",
			{
				class: "ui-dialog-close",
				type: "button",
				commandfor: o.id,
				command: "close",
				"aria-label": "Close",
			},
			iconNode("x"),
		),
	);

/** The dialog's buttons, at its end. */
export const dialogFooterNode = (): Node => el("div", { class: "ui-dialog-footer" });

/** A button's attributes that open dialog `id`, by invoker commands. */
export const openDialog = (id: string) => ({ commandfor: id, command: "show-modal" }) as const;
/** A button's attributes that close dialog `id`. */
export const closeDialog = (id: string) => ({ commandfor: id, command: "close" }) as const;
