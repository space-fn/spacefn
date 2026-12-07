import { type Child, el, iconNode, slot, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";
import type { Tone } from "../status/status.ts";

export interface BannerOptions {
	readonly tone?: Tone;
	/** A Lucide icon before the message; each tone but `neutral` has one by default. */
	readonly icon?: string;
	/** A button or link after the message, such as `Upgrade`. */
	readonly action?: unknown;
	/** Draws a button that hides it, firing `bannerdismiss` on it. */
	readonly dismissible?: boolean;
	/** The dismiss button's accessible name, `Dismiss` by default. */
	readonly dismissLabel?: string;
}

const ICONS: Partial<Record<Tone, string>> = {
	success: "circle-check",
	warning: "triangle-exclamation-point",
	destructive: "circle-exclamation-point",
	info: "info",
};

/** The banner's dismiss button, on its own so a Page can listen to it. */
export const bannerDismissNode = (o: BannerOptions = {}): Node =>
	el(
		"button",
		{
			type: "button",
			class: "ui-banner-dismiss",
			"aria-label": o.dismissLabel ?? kitText("banner.dismiss"),
		},
		iconNode("x"),
	);

/**
 * A full-width announcement bar across the top of a page or section, its
 * message the children: maintenance, a trial ending, a failed payment.
 */
export const bannerNode = (o: BannerOptions = {}, dismiss?: Child): Node => {
	const tone = o.tone ?? "neutral";
	const icon = o.icon ?? ICONS[tone];
	return el(
		"div",
		{
			class: "ui-banner",
			role: tone === "destructive" || tone === "warning" ? "alert" : "status",
			"data-tone": tone,
		},
		icon !== undefined && iconNode(icon),
		o.action !== undefined && el("div", { class: "ui-banner-action" }, slot(o.action)),
		o.dismissible && (dismiss ?? bannerDismissNode(o)),
	);
};
