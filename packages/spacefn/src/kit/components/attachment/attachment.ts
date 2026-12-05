import { el, iconNode, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";

export type AttachmentState = "idle" | "uploading" | "error" | "done";

export interface AttachmentOptions {
	/** The file's name. */
	readonly name: string;
	/** Its size in bytes, shown as `2.4 MB`. */
	readonly size?: number;
	readonly state?: AttachmentState;
	/** How much is sent, 0 to 100, while uploading; left out, the bar moves on its own. */
	readonly progress?: number;
	/** Why it failed, shown in place of the size. */
	readonly error?: string;
	/** A picture to show in place of the icon, such as an image's own URL. */
	readonly preview?: string;
	/** Where the file can be opened; its name becomes a link. */
	readonly href?: string;
	readonly compact?: boolean;
}

const UNITS = ["B", "KB", "MB", "GB", "TB"];

/** A byte count as people read it: `512 B`, `2.4 MB`. */
export const formatBytes = (bytes: number): string => {
	let value = bytes;
	let unit = 0;
	while (value >= 1000 && unit < UNITS.length - 1) {
		value /= 1000;
		unit++;
	}
	return `${unit === 0 ? value : value.toFixed(value < 10 ? 1 : 0)} ${UNITS[unit]}`;
};

const describe = (o: AttachmentOptions) => {
	if (o.state === "error") return o.error ?? kitText("attachment.failed");
	const size = o.size === undefined ? undefined : formatBytes(o.size);
	if (o.state === "uploading")
		return o.progress === undefined
			? kitText("attachment.uploading")
			: `${kitText("attachment.uploading")} ${Math.round(o.progress)}%`;
	return size;
};

/**
 * A file that's attached or on its way: an icon or preview, its name, its
 * size or how far it's uploaded, and any buttons given as children, such as
 * one that takes it out.
 */
export const attachmentNode = (o: AttachmentOptions): Node => {
	const description = describe(o);
	return el(
		"div",
		{
			class: "ui-attachment",
			"data-state": o.state ?? "idle",
			"data-size": o.compact ? "sm" : undefined,
		},
		el(
			"div",
			{ class: "ui-attachment-media" },
			o.preview
				? el("img", { src: o.preview, alt: "" })
				: iconNode(o.state === "error" ? "circle-exclamation-point" : "file"),
		),
		el(
			"div",
			{ class: "ui-attachment-content" },
			o.href
				? el("a", { class: "ui-attachment-title", href: o.href }, o.name)
				: el("span", { class: "ui-attachment-title" }, o.name),
			description === undefined
				? undefined
				: el("span", { class: "ui-attachment-description" }, description),
		),
		o.state === "uploading"
			? el("progress", {
					class: "ui-progress ui-attachment-progress",
					value: o.progress,
					max: 100,
					"aria-label": `Uploading ${o.name}`,
				})
			: undefined,
	);
};

/** Attachments in a list. */
export const attachmentGroupNode = (): Node => el("div", { class: "ui-attachment-group" });
