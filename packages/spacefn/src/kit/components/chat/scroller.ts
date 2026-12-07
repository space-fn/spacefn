import { el, iconNode, slot, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";

export interface MessageScrollerOptions {
	/** What the conversation is, for screen readers: `Chat with Ada`. `Messages` by default. */
	readonly label?: string;
	/** Draws a button at the top that loads older messages. */
	readonly older?: boolean;
	/** The older button's text, `Load older messages` by default. */
	readonly olderLabel?: string;
	/** Older messages are on their way: the button waits with a spinner. */
	readonly loading?: boolean;
	readonly id?: string;
}

/** The button at the top that asks for older messages. */
export const olderButtonNode = (o: MessageScrollerOptions): Node =>
	el(
		"button",
		{
			type: "button",
			class: "ui-button ui-message-scroller-older",
			"data-variant": "ghost",
			"data-size": "sm",
			disabled: o.loading,
			"aria-busy": o.loading ? "true" : undefined,
		},
		o.loading && iconNode("loader-circle", { class: "ui-message-scroller-spin" }),
		o.olderLabel ?? kitText("chat.loadOlder"),
	);

/**
 * A conversation that keeps to its newest message while new ones arrive,
 * unless the reader has scrolled up: then a `Jump to latest` button counts
 * what came in. With `older`, a button at the top asks for older messages; a
 * Page gets `onLoadOlder`, and in `defineUi()` the scroller fires `loadolder`.
 * Its children are the messages; give it a height.
 */
export const messageScrollerNode = (o: MessageScrollerOptions = {}, older?: unknown): Node =>
	el(
		"div",
		{
			class: "ui-message-scroller",
			id: o.id,
			role: "log",
			"aria-label": o.label ?? kitText("chat.messages"),
			tabindex: 0,
		},
		el(
			"div",
			{ class: "ui-message-scroller-top" },
			o.older && (older === undefined ? olderButtonNode(o) : slot(older)),
		),
		el(
			"button",
			{
				type: "button",
				class: "ui-button ui-message-scroller-latest",
				"data-variant": "outline",
				"data-size": "sm",
				"aria-label": kitText("chat.jumpToLatest"),
			},
			iconNode("arrow-down"),
			kitText("chat.latest"),
		),
	);
