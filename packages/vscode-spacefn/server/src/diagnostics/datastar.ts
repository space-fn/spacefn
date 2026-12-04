import type { TextDocument } from "vscode-languageserver-textdocument";
import {
	CodeActionKind,
	DiagnosticSeverity,
	type CodeAction,
	type Diagnostic,
	type Range,
} from "vscode-languageserver/node";

import { taggedTemplates } from "../lib/templates";

function findHtmlAttributes(htmlText: string): { name: string; start: number; end: number }[] {
	const attributes: { name: string; start: number; end: number }[] = [];
	let index = 0;

	while (index < htmlText.length) {
		if (htmlText[index] !== "<") {
			index++;
			continue;
		}
		if (htmlText.startsWith("<!--", index)) {
			const commentEnd = htmlText.indexOf("-->", index + 4);
			index = commentEnd === -1 ? htmlText.length : commentEnd + 3;
			continue;
		}

		let cursor = index + 1;
		if (htmlText[cursor] === "/" || htmlText[cursor] === "!" || htmlText[cursor] === "?") {
			index++;
			continue;
		}
		if (!/[a-z]/i.test(htmlText[cursor] ?? "")) {
			index++;
			continue;
		}

		while (cursor < htmlText.length && !/[\s/>]/.test(htmlText[cursor]!)) cursor++;

		while (cursor < htmlText.length) {
			while (/\s/.test(htmlText[cursor] ?? "")) cursor++;
			if (htmlText[cursor] === ">") {
				index = cursor + 1;
				break;
			}
			if (htmlText[cursor] === "/" && htmlText[cursor + 1] === ">") {
				index = cursor + 2;
				break;
			}

			const start = cursor;
			while (cursor < htmlText.length && !/[\s=/>]/.test(htmlText[cursor]!)) cursor++;
			if (cursor === start) {
				cursor++;
				continue;
			}
			const name = htmlText.slice(start, cursor);
			while (/\s/.test(htmlText[cursor] ?? "")) cursor++;
			if (htmlText[cursor] === "=") {
				cursor++;
				while (/\s/.test(htmlText[cursor] ?? "")) cursor++;
				const quote =
					htmlText[cursor] === "'" || htmlText[cursor] === '"' ? htmlText[cursor] : null;
				if (quote) {
					cursor++;
					while (cursor < htmlText.length && htmlText[cursor] !== quote) cursor++;
					if (cursor < htmlText.length) cursor++;
				} else {
					while (cursor < htmlText.length && !/[\s>]/.test(htmlText[cursor]!)) cursor++;
				}
			}
			attributes.push({ name, start, end: cursor });
		}
		if (cursor >= htmlText.length) index = htmlText.length;
	}

	return attributes;
}

/** How `html` templates are checked: see the `spacefn.datastar.validate` setting. */
export type DatastarValidation = "datastar-only" | "strict" | "off";

export const datastarValidations: readonly DatastarValidation[] = [
	"datastar-only",
	"strict",
	"off",
];

const SOURCE = "spacefn-datastar";
/** Diagnostic code for a plugin typo; its `data` holds the fix. */
export const TYPO_CODE = "datastar-typo";

/** Datastar 1.0 attribute plugins, free and Pro. */
export const datastarPlugins = [
	"attr",
	"bind",
	"class",
	"computed",
	"effect",
	"ignore",
	"ignore-morph",
	"indicator",
	"init",
	"json-signals",
	"on",
	"on-intersect",
	"on-interval",
	"on-signal-patch",
	"on-signal-patch-filter",
	"preserve-attr",
	"ref",
	"show",
	"signals",
	"style",
	"text",
	// Pro
	"animate",
	"custom-validity",
	"match-media",
	"on-raf",
	"on-resize",
	"persist",
	"query-string",
	"replace-url",
	"scroll-into-view",
	"view-transition",
];

/** Datastar 1.0 modifiers (the part after `__`, before any `.` argument). */
export const datastarModifiers = [
	"once",
	"passive",
	"capture",
	"case",
	"delay",
	"debounce",
	"throttle",
	"viewtransition",
	"window",
	"document",
	"outside",
	"prevent",
	"stop",
	"duration",
	"exit",
	"half",
	"full",
	"threshold",
	"leading",
	"notrailing",
	"noleading",
	"trailing",
	"self",
	"terse",
	"session",
	"filter",
	"history",
	"smooth",
	"instant",
	"auto",
	"hstart",
	"hcenter",
	"hend",
	"hnearest",
	"vstart",
	"vcenter",
	"vend",
	"vnearest",
	"focus",
	"ifmissing",
	"prop",
	"event",
];

/** Common plain `data-*` names that sit near a plugin name but are not typos. */
const plainNames = new Set([
	"id",
	"state",
	"side",
	"open",
	"size",
	"variant",
	"value",
	"key",
	"index",
	"testid",
	"test",
	"next",
	"hint",
	"unit",
	"kind",
	"mode",
	"type",
	"role",
	"name",
	"slot",
	"sort",
	"step",
	"tone",
	"view",
]);

/** Names shorter than this are never treated as typos: too many real ones sit one edit away. */
const MIN_TYPO_LENGTH = 4;

/** Edit distance counting a swap of two neighbours as one edit. */
function editDistance(a: string, b: string): number {
	const d = Array.from({ length: a.length + 1 }, (_, i) =>
		Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
	);
	for (let i = 1; i <= a.length; i++)
		for (let j = 1; j <= b.length; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
				d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
		}
	return d[a.length]![b.length]!;
}

/** The plugin `name` is likely a typo of, if any. Short names only allow one edit. */
export function nearestPlugin(name: string): string | undefined {
	if (name.length < MIN_TYPO_LENGTH || plainNames.has(name)) return undefined;
	const max = name.length <= 4 ? 1 : 2;
	let best: string | undefined;
	let bestDistance = max + 1;
	for (const plugin of datastarPlugins) {
		const distance = editDistance(name, plugin);
		if (distance > 0 && distance < bestDistance) {
			best = plugin;
			bestDistance = distance;
		}
	}
	return best;
}

/** Splits `data-<plugin>[:key][__mod[.arg]...]`. */
function parseAttribute(name: string) {
	const rest = name.slice("data-".length);
	const modAt = rest.indexOf("__");
	const head = modAt === -1 ? rest : rest.slice(0, modAt);
	const keyAt = head.indexOf(":");
	return {
		plugin: keyAt === -1 ? head : head.slice(0, keyAt),
		hasKey: keyAt !== -1,
		modifiers: modAt === -1 ? "" : rest.slice(modAt),
	};
}

export async function validateDatastarAttributes(
	doc: TextDocument,
	htmlText: string,
	contentStart: number,
	mode: DatastarValidation = "datastar-only",
): Promise<Diagnostic[]> {
	const diagnostics: Diagnostic[] = [];
	if (mode === "off") return diagnostics;
	const rangeOf = (start: number, end: number): Range => ({
		start: doc.positionAt(contentStart + start),
		end: doc.positionAt(contentStart + end),
	});

	for (const attribute of findHtmlAttributes(htmlText)) {
		if (!attribute.name.startsWith("data-")) continue;
		const { plugin, hasKey, modifiers } = parseAttribute(attribute.name);
		const datastarSyntax = hasKey || modifiers !== "";
		const known = datastarPlugins.includes(plugin);
		const suggestion = known ? undefined : nearestPlugin(plugin);
		const fix = suggestion && {
			replacement: `data-${suggestion}`,
			range: rangeOf(attribute.start, attribute.start + "data-".length + plugin.length),
		};

		if (!known && (mode === "strict" || datastarSyntax)) {
			diagnostics.push({
				severity: DiagnosticSeverity.Warning,
				range: rangeOf(attribute.start, attribute.end),
				message:
					`Unknown DataStar plugin: "${plugin}".` +
					(suggestion ? ` Did you mean "data-${suggestion}"?` : ""),
				source: SOURCE,
				...(fix && { code: TYPO_CODE, data: fix }),
			});
		} else if (fix) {
			diagnostics.push({
				severity: DiagnosticSeverity.Hint,
				range: rangeOf(attribute.start, attribute.start + attribute.name.length),
				message: `Not a Datastar plugin. Did you mean "data-${suggestion}"?`,
				source: SOURCE,
				code: TYPO_CODE,
				data: fix,
			});
		}

		for (const mod of modifiers.split("__").filter(Boolean)) {
			const modName = mod.split(".")[0]!;
			if (datastarModifiers.includes(modName)) continue;
			const modStart = attribute.start + attribute.name.indexOf(`__${mod}`) + 2;
			diagnostics.push({
				severity: DiagnosticSeverity.Warning,
				range: rangeOf(modStart, modStart + mod.length),
				message: `Unknown DataStar modifier: "${modName}".`,
				source: SOURCE,
			});
		}
	}

	return diagnostics;
}

export async function validateHtmlDatastar(
	doc: TextDocument,
	mode: DatastarValidation = "datastar-only",
): Promise<Diagnostic[]> {
	const text = doc.getText();
	const diagnostics: Diagnostic[] = [];
	if (mode === "off") return diagnostics;
	for (const tpl of taggedTemplates(text, ["html"])) {
		const htmlText = text.slice(tpl.contentStart, tpl.end);
		diagnostics.push(...(await validateDatastarAttributes(doc, htmlText, tpl.contentStart, mode)));
	}
	return diagnostics;
}

/** Quick fixes ("Change to `data-show`") for the plugin typos among `diagnostics`. */
export function datastarCodeActions(uri: string, diagnostics: Diagnostic[]): CodeAction[] {
	return diagnostics
		.filter((d) => d.source === SOURCE && d.code === TYPO_CODE && d.data)
		.map((d) => {
			const { replacement, range } = d.data as { replacement: string; range: Range };
			return {
				title: `Change to \`${replacement}\``,
				kind: CodeActionKind.QuickFix,
				diagnostics: [d],
				isPreferred: true,
				edit: { changes: { [uri]: [{ range, newText: replacement }] } },
			};
		});
}
