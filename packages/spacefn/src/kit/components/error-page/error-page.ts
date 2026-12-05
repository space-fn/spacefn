import { el, iconNode, slot, type Node } from "../../core/node.ts";

export interface ErrorPageOptions {
	/** The HTTP status: 404, 403 and 500 have their own words and icon. */
	readonly status: number;
	/** The heading; the status's own by default, such as `Page not found`. */
	readonly title?: string;
	readonly message?: string;
	/** Buttons or links under the message, such as `Go home`. */
	readonly actions?: unknown;
}

const WORDS: Record<number, { title: string; message: string; icon: string }> = {
	403: {
		title: "Access denied",
		message: "You don't have permission to view this page.",
		icon: "lock",
	},
	404: {
		title: "Page not found",
		message: "The page you're looking for doesn't exist or has moved.",
		icon: "file-question-mark",
	},
	500: {
		title: "Something went wrong",
		message: "An unexpected error stopped this page. Try again in a moment.",
		icon: "server-crash",
	},
};

/** The words a status shows, a server error's for any 5xx without its own. */
export const errorWords = (status: number) =>
	WORDS[status] ??
	(status >= 500
		? WORDS[500]!
		: { title: "Something's not right", message: "", icon: "circle-exclamation-point" });

/** A whole page's error: the status, what went wrong and what to do next. */
export const errorPageNode = (o: ErrorPageOptions): Node => {
	const words = errorWords(o.status);
	const message = o.message ?? words.message;
	return el(
		"section",
		{ class: "ui-error-page", "data-status": o.status },
		el("div", { class: "ui-error-page-media" }, iconNode(words.icon)),
		el("p", { class: "ui-error-page-status" }, String(o.status)),
		el("h1", { class: "ui-error-page-title" }, o.title ?? words.title),
		message !== "" && el("p", { class: "ui-error-page-message" }, message),
		o.actions !== undefined && el("div", { class: "ui-error-page-actions" }, slot(o.actions)),
	);
};
