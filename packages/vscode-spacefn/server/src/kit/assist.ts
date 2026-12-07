/** Kit completion and hover: `ui-*` classes and their `data-variant` / `data-size` values. */
import type { TextDocument } from "vscode-languageserver-textdocument";
import type { CompletionItem, Hover } from "vscode-languageserver/node";

import { maskHoles } from "../lib/datastar";
import { templateAt } from "../lib/templates";
import type { KitCatalog, KitClass } from "./catalog";

/** Where the cursor is, for the Kit: in a class list, or in a variant or size value. */
export type KitContext =
	| { kind: "class"; start: number; end: number }
	| { kind: "variant" | "size"; start: number; end: number; classes: string[] };

const UI_WORD = /\bui-[a-z0-9-]+/g;

const wordEnd = (text: string, offset: number) => {
	let end = offset;
	while (end < text.length && /[\w-]/.test(text[end]!)) end++;
	return end;
};

/** The context at `offset` inside an `html` template body that starts at `contentStart`. */
function htmlContext(
	text: string,
	offset: number,
	contentStart: number,
	end: number,
): KitContext | null {
	const { masked } = maskHoles(text.slice(contentStart, end));
	const at = offset - contentStart;
	const before = masked.slice(0, at);
	const tagStart = before.lastIndexOf("<");
	if (tagStart === -1 || before.lastIndexOf(">") > tagStart) return null;
	const inTag = before.slice(tagStart);
	const close = masked.indexOf(">", at);
	const tag = masked.slice(tagStart, close === -1 ? masked.length : close);
	const wordEndAt = contentStart + wordEnd(masked, at);

	const cls = /\bclass\s*=\s*(["'])([^"']*)$/.exec(inTag);
	if (cls) {
		const word = /[\w-]*$/.exec(cls[2]!)![0];
		return { kind: "class", start: offset - word.length, end: wordEndAt };
	}
	const value = /\bdata-(variant|size)\s*=\s*(["'])([\w-]*)$/.exec(inTag);
	if (value) {
		const classList = /\bclass\s*=\s*["']([^"']*)["']/.exec(tag)?.[1] ?? "";
		return {
			kind: value[1] as "variant" | "size",
			start: offset - value[3]!.length,
			end: wordEndAt,
			classes: classList.match(UI_WORD) ?? [],
		};
	}
	return null;
}

/** The context at `offset` in an Effect UI builder chain or an `el(…)` attributes object. */
function builderContext(text: string, offset: number): KitContext | null {
	const before = text.slice(Math.max(0, offset - 400), offset);
	const wordEndAt = wordEnd(text, offset);

	const classCall = /\.class\(((?:\s*(["'`])[^"'`]*\2\s*,)*)\s*(["'`])([^"'`]*)$/.exec(before);
	const classKey = /["']?\bclass["']?\s*[:,]\s*(["'`])([^"'`]*)$/.exec(before);
	const classWord = classCall?.[4] ?? classKey?.[2];
	if (classWord !== undefined) {
		const word = /[\w-]*$/.exec(classWord)![0];
		return { kind: "class", start: offset - word.length, end: wordEndAt };
	}

	const value = /["']data-(variant|size)["']\s*[:,]\s*(["'`])([\w-]*)$/.exec(before);
	if (!value) return null;
	// The element being built: from its `h.<tag>` or `el(` to the end of the line.
	const anchor = [...before.matchAll(/\bh\.[a-zA-Z]+|\bel\(/g)].at(-1)?.index ?? 0;
	const lineEnd = text.indexOf("\n", offset);
	const segment = before.slice(anchor) + text.slice(offset, lineEnd === -1 ? text.length : lineEnd);
	return {
		kind: value[1] as "variant" | "size",
		start: offset - value[3]!.length,
		end: wordEndAt,
		classes: segment.match(UI_WORD) ?? [],
	};
}

/** The Kit context at `offset` of a JS/TS source, in an `html` template or a builder. */
export function kitContext(text: string, offset: number): KitContext | null {
	const tpl = templateAt(text, offset, ["html"]);
	if (tpl && offset >= tpl.contentStart && offset <= tpl.end) {
		const inHole = tpl.holes.some((h) => offset > h.start && offset < h.end);
		if (!inHole) return htmlContext(text, offset, tpl.contentStart, tpl.end);
	}
	return builderContext(text, offset);
}

/** The values for a variant or size, from the classes in context, else from every class. */
export function kitValues(kit: KitCatalog, kind: "variant" | "size", classes: string[]) {
	const field = kind === "variant" ? "variants" : "sizes";
	const own = classes
		.map((c) => kit.classes.get(c))
		.filter((c): c is KitClass => !!c?.[field].length);
	const from = own.length ? own : [...kit.classes.values()].filter((c) => c[field].length);
	const values = new Map<string, string[]>();
	for (const c of from) for (const v of c[field]) values.set(v, [...(values.get(v) ?? []), c.name]);
	return values;
}

const list = (values: string[]) => values.map((v) => `\`${v}\``).join(" · ");

/** Markdown describing a Kit class. */
export function classDoc(kit: KitCatalog, entry: KitClass): string {
	const parts = [...kit.classes.keys()].filter((name) => name.startsWith(`${entry.name}-`));
	return [
		`**${entry.name}** · Kit`,
		entry.description,
		entry.variants.length ? `**data-variant:** ${list(entry.variants)}` : undefined,
		entry.sizes.length ? `**data-size:** ${list(entry.sizes)}` : undefined,
		parts.length ? `**Parts:** ${list(parts)}` : undefined,
	]
		.filter(Boolean)
		.join("\n\n");
}

/** Completions for the Kit context at `offset`, or null outside one. */
export function kitCompletions(
	kit: KitCatalog,
	doc: TextDocument,
	text: string,
	offset: number,
): CompletionItem[] | null {
	const ctx = kitContext(text, offset);
	if (!ctx) return null;
	const range = { start: doc.positionAt(ctx.start), end: doc.positionAt(ctx.end) };
	if (ctx.kind === "class") {
		return [...kit.classes.values()].map((entry) => ({
			label: entry.name,
			kind: 7, // Class
			detail: entry.description ?? "Kit class",
			documentation: { kind: "markdown", value: classDoc(kit, entry) },
			textEdit: { range, newText: entry.name },
			sortText: `0${entry.name}`,
		}));
	}
	return [...kitValues(kit, ctx.kind, ctx.classes)].map(([value, owners]) => ({
		label: value,
		kind: 20, // EnumMember
		detail: `data-${ctx.kind} of ${owners.join(", ")}`,
		textEdit: { range, newText: value },
	}));
}

/** Hover for a Kit class, or for a variant or size value, at `offset`. */
export function kitHover(
	kit: KitCatalog,
	doc: TextDocument,
	text: string,
	offset: number,
): Hover | null {
	let start = offset;
	while (start > 0 && /[\w-]/.test(text[start - 1]!)) start--;
	const end = wordEnd(text, offset);
	const word = text.slice(start, end);
	if (!word) return null;
	const range = { start: doc.positionAt(start), end: doc.positionAt(end) };

	const entry = kit.classes.get(word);
	// A `-` can't be in a JS name, so a Kit class here is in a string, a template or CSS.
	if (entry) return { contents: { kind: "markdown", value: classDoc(kit, entry) }, range };

	const ctx = kitContext(text, start);
	if (ctx && ctx.kind !== "class") {
		const owners = kitValues(kit, ctx.kind, ctx.classes).get(word);
		if (owners) {
			const value = `**data-${ctx.kind}="${word}"** · Kit\n\nOn ${list(owners)}.`;
			return { contents: { kind: "markdown", value }, range };
		}
	}
	return null;
}
