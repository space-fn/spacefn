/** Theme tokens: completion and hover for `--name`, with a swatch for each colour of a value. */
import type * as cssService from "vscode-css-languageservice";
import { TextDocument } from "vscode-languageserver-textdocument";
import type { CompletionItem } from "vscode-languageserver/node";

import type { KitCatalog, Token } from "./catalog";

type Color = { red: number; green: number; blue: number; alpha: number };

const hex = (c: Color) =>
	"#" +
	[c.red, c.green, c.blue, c.alpha]
		.map((n) =>
			Math.round(Math.min(Math.max(n, 0), 1) * 255)
				.toString(16)
				.padStart(2, "0"),
		)
		.join("");

/** The colours in a CSS value, in order: both of a `light-dark()` pair. */
export function valueColors(cssLS: cssService.LanguageService, value: string): string[] {
	const doc = TextDocument.create("file:///token.css", "css", 1, `a{b:${value}}`);
	return cssLS
		.findDocumentColors(doc, cssLS.parseStylesheet(doc))
		.sort((a, b) => doc.offsetAt(a.range.start) - doc.offsetAt(b.range.start))
		.map((info) => hex(info.color));
}

/** A small square of `color` as a Markdown image. */
export function swatch(color: string): string {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14"><rect width="14" height="14" rx="3" fill="${color}" stroke="#8888" /></svg>`;
	return `![${color}](data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")})`;
}

/** Markdown for a token: its value, where it is set, and a swatch per colour. */
export function tokenDoc(cssLS: cssService.LanguageService, token: Token): string {
	const colors = valueColors(cssLS, token.value);
	const pair = token.value.startsWith('light-dark(') && colors.length === 2;
	const swatches = colors.length
		? "\n\n" +
			colors
				.map((c, i) => `${swatch(c)} ${pair ? (i ? "dark " : "light ") : ""}\`${c}\``)
				.join("  ")
		: "";
	const from = token.source === "Kit" ? "Kit default" : token.source;
	return `**${token.name}** · ${from}\n\n\`\`\`css\n${token.value}\n\`\`\`${swatches}`;
}

/** The tokens to offer: the Kit's and the App's theme, then any others the workspace sets. */
export function allTokens(kit: KitCatalog | null, extra: Map<string, string>): Map<string, Token> {
	const tokens = new Map(kit?.tokens);
	for (const [name, value] of extra)
		if (!tokens.has(name)) tokens.set(name, { name, value, source: "variables.css" });
	return tokens;
}

/** Completion items for tokens; `edit` turns a name into the item's text edit. */
export function tokenItems(
	cssLS: cssService.LanguageService,
	tokens: Map<string, Token>,
	prefix: string,
	edit: (name: string) => CompletionItem["textEdit"],
): CompletionItem[] {
	return [...tokens.values()]
		.filter((t) => t.name.toLowerCase().startsWith(prefix.toLowerCase()))
		.map((t) => ({
			label: t.name,
			kind: valueColors(cssLS, t.value).length ? 16 : 10, // Color : Property
			detail: t.value,
			documentation: { kind: "markdown", value: tokenDoc(cssLS, t) },
			textEdit: edit(t.name),
		}));
}
