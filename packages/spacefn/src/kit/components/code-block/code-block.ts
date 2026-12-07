import { el, type Node } from "../../core/node.ts";

export interface CodeBlockOptions {
	readonly code: string;
	readonly language?: string;
	/** A file name or title above the code. */
	readonly title?: string;
}

/** Preformatted code that scrolls sideways. */
export const codeBlockNode = (o: CodeBlockOptions): Node =>
	el(
		"figure",
		{ class: "ui-code-block" },
		o.title !== undefined && el("figcaption", { class: "ui-code-block-title" }, o.title),
		el(
			"pre",
			{ class: "ui-code-block-pre", tabindex: "0" },
			el("code", { "data-language": o.language }, o.code),
		),
	);
