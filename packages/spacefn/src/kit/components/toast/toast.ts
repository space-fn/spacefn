import { el, iconNode, variant, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";

export interface ToastOptions {
	readonly title: string;
	readonly description?: string;
	readonly variant?: "default" | "success" | "error";
}

/** One toast. */
export const toastNode = (o: ToastOptions): Node =>
	el(
		"div",
		{
			class: "ui-toast",
			role: o.variant === "error" ? "alert" : "status",
			"data-variant": variant(o.variant),
		},
		o.variant === "success" && iconNode("circle-check"),
		o.variant === "error" && iconNode("circle-exclamation-point"),
		el(
			"div",
			{ class: "ui-toast-content" },
			el("div", { class: "ui-toast-title" }, o.title),
			o.description !== undefined && el("div", { class: "ui-toast-description" }, o.description),
		),
		el(
			"button",
			{ class: "ui-toast-close", type: "button", "aria-label": kitText("toast.dismiss") },
			iconNode("x"),
		),
	);

/**
 * Where toasts show, a manual popover so they sit above dialogs. Server
 * toasts, such as a Command's flash, go in its children; on a Datastar page
 * `defineUi()` shows them and adds more with `toast()`.
 */
export const toasterNode = (): Node =>
	el("section", {
		class: "ui-toaster",
		popover: "manual",
		"aria-label": kitText("notifications.label"),
		// For the toasts the browser script adds.
		"data-dismiss": kitText("toast.dismiss"),
	});
