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

export interface AvatarGroupOptions {
	readonly items: ReadonlyArray<AvatarOptions>;
	/** How many to show before the rest become `+3`. All by default. */
	readonly max?: number;
	readonly size?: AvatarOptions["size"];
	/** Who they are, for screen readers: `Assignees`. */
	readonly label?: string;
}

/** Users' pictures overlapping in a row, the ones past `max` counted at the end. */
export const avatarGroupNode = (o: AvatarGroupOptions): Node => {
	const shown = o.max === undefined ? o.items : o.items.slice(0, o.max);
	const rest = o.items.length - shown.length;
	return el(
		"div",
		{ class: "ui-avatar-group", role: "group", "aria-label": o.label },
		shown.map((item) => avatarNode(o.size ? { size: o.size, ...item } : item)),
		rest > 0 &&
			el(
				"span",
				{
					class: "ui-avatar ui-avatar-more",
					"data-size": variant(o.size),
					title: o.items
						.slice(shown.length)
						.map((item) => item.alt ?? item.fallback ?? "")
						.filter(Boolean)
						.join(", "),
				},
				el("span", { class: "ui-avatar-fallback" }, `+${rest}`),
			),
	);
};
