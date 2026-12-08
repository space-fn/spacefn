import { el, iconNode, slot, type Node } from "../../core/node.ts";
import { kitText } from "../../lang.ts";

export interface ErrorPageOptions {
	/** The HTTP status: 403, 404, 500 and 503 have their own words and icon. */
	readonly status: number;
	/** The heading; the status's own by default, such as `Page not found`. */
	readonly title?: string;
	readonly message?: string;
	/** Buttons or links under the message, such as `Go home`. */
	readonly actions?: unknown;
}

const STATUS: Record<
	number,
	{ key: "forbidden" | "notFound" | "server" | "unavailable"; icon: string }
> = {
	403: { key: "forbidden", icon: "lock" },
	404: { key: "notFound", icon: "file-question-mark" },
	500: { key: "server", icon: "server-crash" },
	503: { key: "unavailable", icon: "construction" },
};

/** The words a status shows, a server error's for any 5xx without its own. */
export const errorWords = (status: number) => {
	const known = STATUS[status] ?? (status >= 500 ? STATUS[500] : undefined);
	if (!known)
		return { title: kitText("error.other.title"), message: "", icon: "circle-exclamation-point" };
	return {
		title: kitText(`error.${known.key}.title`),
		message: kitText(`error.${known.key}.message`),
		icon: known.icon,
	};
};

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
