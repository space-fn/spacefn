import { el, iconNode, slot, type Node } from "../../core/node.ts";
import { avatarNode, type AvatarOptions } from "../avatar/avatar.ts";
import { relativeTimeNode } from "../relative-time/relative-time.ts";
import type { Tone } from "../status/status.ts";

/** Whose side of the conversation a message sits on: the reader's own, at the end, or another's. */
export type Side = "own" | "other";

export interface MessageOptions {
	/** Who wrote it. */
	readonly author?: string;
	/** Their picture, beside the message. */
	readonly avatar?: AvatarOptions;
	/** When it was sent, shown as `3 minutes ago` and kept current. */
	readonly at?: Date | number | string;
	/** When it was sent, as text of your own: `9:41`. Shown in place of `at`. */
	readonly time?: string;
	/** What `at` is counted from, now by default. */
	readonly now?: Date | number;
	readonly locale?: string;
	/** `own` puts it at the end, picture last. */
	readonly side?: Side;
	/** What it says: text, bubbles or anything else. Children go under it. */
	readonly body?: unknown;
	/** Buttons shown while it's hovered or focused, such as Reply or a menu. */
	readonly actions?: unknown;
}

const sentAt = (o: MessageOptions) =>
	o.time !== undefined
		? el("span", { class: "ui-message-time" }, o.time)
		: o.at !== undefined &&
			relativeTimeNode({
				date: o.at,
				...(o.now === undefined ? {} : { now: o.now }),
				...(o.locale === undefined ? {} : { locale: o.locale }),
			});

/**
 * One message in a conversation: a picture, who wrote it and when, then its
 * `body` and children. Its `actions` show while it's hovered or focused.
 */
export const messageNode = (o: MessageOptions = {}): Node => {
	const time = sentAt(o);
	return el(
		"article",
		{ class: "ui-message", "data-side": o.side === "own" ? "own" : undefined },
		o.avatar && avatarNode({ size: "sm", ...o.avatar }),
		(o.author !== undefined || time) &&
			el(
				"div",
				{ class: "ui-message-header" },
				o.author !== undefined && el("span", { class: "ui-message-author" }, o.author),
				time,
			),
		o.actions !== undefined && el("div", { class: "ui-message-actions" }, slot(o.actions)),
		o.body !== undefined && el("div", { class: "ui-message-body" }, slot(o.body)),
	);
};

export interface BubbleOptions {
	/** `own` fills it with the primary colour, at the end. Its group's side by default. */
	readonly side?: Side;
	/** A colour for what it says: `destructive` for one that failed to send, say. */
	readonly tone?: Tone;
}

/** A chat bubble around its children. Several in a row go in `bubbleGroup`, which joins their corners. */
export const bubbleNode = (o: BubbleOptions = {}): Node =>
	el("div", {
		class: "ui-bubble",
		"data-side": o.side,
		"data-tone": o.tone === undefined || o.tone === "neutral" ? undefined : o.tone,
	});

export interface BubbleGroupOptions {
	readonly side?: Side;
	/** Who sent them, for screen readers. */
	readonly label?: string;
}

/** Consecutive bubbles from one sender, stacked with their touching corners tightened. */
export const bubbleGroupNode = (o: BubbleGroupOptions = {}): Node =>
	el("div", {
		class: "ui-bubble-group",
		role: "group",
		"aria-label": o.label,
		"data-side": o.side ?? "other",
	});

export interface MarkerOptions {
	/** `date` draws rules either side, for `Today`; `note` is a quiet line, for `Ada joined`. */
	readonly variant?: "date" | "note";
	readonly icon?: string;
}

/** A divider between messages: a day, or a note on what happened, its children. */
export const markerNode = (o: MarkerOptions = {}): Node =>
	el(
		"div",
		{ class: "ui-marker", role: "note", "data-variant": o.variant ?? "date" },
		o.icon !== undefined && iconNode(o.icon),
	);
