import { el, variant, type Node } from "../../core/node.ts";

export interface AvatarOptions {
	readonly src?: string;
	readonly alt?: string;
	/** Shown when there's no image, or under it while it loads: initials, say. */
	readonly fallback?: string;
	readonly size?: "default" | "sm" | "lg";
}

/** A user's picture, with initials under it. */
export const avatarNode = (o: AvatarOptions = {}): Node =>
	el(
		"span",
		{ class: "ui-avatar", "data-size": variant(o.size) },
		o.fallback !== undefined &&
			el(
				"span",
				{ class: "ui-avatar-fallback", "aria-hidden": o.src ? "true" : undefined },
				o.fallback,
			),
		o.src !== undefined && el("img", { class: "ui-avatar-image", src: o.src, alt: o.alt ?? "" }),
	);
