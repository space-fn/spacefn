import type { TextDocument } from "vscode-languageserver-textdocument";
import type { Hover } from "vscode-languageserver/node";

import { datastarDocs, datastarModifierDocs } from "../completion/data";
import { datastarPlugins } from "../diagnostics/datastar";
import { htmlAttributes, maskHoles, parseDatastarName } from "../lib/datastar";

/** Markdown for the plugin `data-<plugin>`, if it is one. */
export function pluginDoc(plugin: string): string | undefined {
	const info = datastarDocs[`data-${plugin}`];
	if (info) {
		const mods = info.modifiers.length ? info.modifiers.map((m) => `\`${m}\``).join(", ") : "none";
		return [
			`**data-${plugin}** · Datastar`,
			info.description,
			`**Syntax:** \`${info.syntax}\``,
			`**Modifiers:** ${mods}`,
			"```html\n" + info.example + "\n```",
		].join("\n\n");
	}
	if (datastarPlugins.includes(plugin)) return `**data-${plugin}** · Datastar plugin`;
	return undefined;
}

/** Markdown for the modifier `__<name>`, if it is one. */
export function modifierDoc(name: string): string | undefined {
	const info = datastarModifierDocs[name];
	if (!info) return undefined;
	const args = info.args ? `\n\n**Args:** ${info.args}` : "";
	return `**__${name}** · Datastar modifier\n\n${info.description}${args}`;
}

/**
 * Hover on a Datastar attribute name in an `html` template: the modifier under the cursor,
 * or else the plugin.
 */
export function datastarHover(
	doc: TextDocument,
	htmlText: string,
	contentStart: number,
	offset: number,
): Hover | null {
	const at = offset - contentStart;
	const attribute = htmlAttributes(maskHoles(htmlText).masked).find(
		(a) => at >= a.start && at <= a.start + a.name.length,
	);
	if (!attribute?.name.startsWith("data-")) return null;
	const { plugin, modifiers } = parseDatastarName(attribute.name);
	const within = at - attribute.start;
	const range = (start: number, end: number) => ({
		start: doc.positionAt(contentStart + attribute.start + start),
		end: doc.positionAt(contentStart + attribute.start + end),
	});

	const modifier = modifiers.find((m) => within >= m.start - 2 && within <= m.end);
	if (modifier) {
		const value = modifierDoc(modifier.name);
		return value
			? { contents: { kind: "markdown", value }, range: range(modifier.start - 2, modifier.end) }
			: null;
	}
	const value = pluginDoc(plugin);
	const nameEnd = modifiers.length ? modifiers[0]!.start - 2 : attribute.name.length;
	return value ? { contents: { kind: "markdown", value }, range: range(0, nameEnd) } : null;
}
