import type { TextDocument } from "vscode-languageserver-textdocument";
import {
	CodeActionKind,
	DiagnosticSeverity,
	type CodeAction,
	type Diagnostic,
	type Range,
} from "vscode-languageserver/node";

import {
	declaredSignals,
	holeCouldDeclare,
	htmlAttributes,
	maskHoles,
	parseDatastarName,
	signalUses,
} from "../lib/datastar";
import { taggedTemplates } from "../lib/templates";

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
/** Diagnostic code for a `$signal` nothing in the file declares. */
export const UNDECLARED_CODE = "datastar-undeclared-signal";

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

	for (const attribute of htmlAttributes(maskHoles(htmlText).masked)) {
		if (!attribute.name.startsWith("data-")) continue;
		const { plugin, key, modifierText: modifiers } = parseDatastarName(attribute.name);
		const datastarSyntax = key !== undefined || modifiers !== "";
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
	const bodies = taggedTemplates(text, ["html"]).map((tpl) => ({
		start: tpl.contentStart,
		html: text.slice(tpl.contentStart, tpl.end),
	}));
	for (const body of bodies)
		diagnostics.push(...(await validateDatastarAttributes(doc, body.html, body.start, mode)));
	diagnostics.push(...undeclaredSignals(doc, bodies));
	return diagnostics;
}

/**
 * Flags a `$signal` no template in the file declares. Signals are page-wide, so any hole that
 * could render a declaration (more HTML, attributes, or a `data-signals` value) turns it off.
 */
function undeclaredSignals(doc: TextDocument, bodies: { start: number; html: string }[]) {
	if (bodies.some((body) => holeCouldDeclare(body.html))) return [];
	const declared = new Set(bodies.flatMap((body) => declaredSignals(body.html)));
	return bodies.flatMap((body) =>
		signalUses(body.html)
			.filter((use) => !declared.has(use.name))
			.map((use): Diagnostic => ({
				severity: DiagnosticSeverity.Warning,
				range: {
					start: doc.positionAt(body.start + use.start),
					end: doc.positionAt(body.start + use.end),
				},
				message: `Undeclared signal: "$${use.name}". Declare it with data-signals, data-bind or data-computed.`,
				source: SOURCE,
				code: UNDECLARED_CODE,
			})),
	);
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
