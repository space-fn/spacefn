import { Result } from "effect";

import { ParseError } from "./errors.ts";
import type { EdgeStyle } from "./svg.ts";

/** One meaningful line of a diagram's source. */
export interface Line {
	/** The line's text, trimmed, without a trailing `%%` comment. */
	readonly text: string;
	/** 1-based line number in the original source. */
	readonly number: number;
	/** Leading spaces (a tab counts as 4) before the text, for indentation-based types. */
	readonly indent: number;
	/** 1-based column where `text` starts. */
	readonly column: number;
}

/** A diagram's source split into lines, with front matter and comments removed. */
export interface Source {
	readonly title: string | undefined;
	/** How graph edges are drawn: smoothstep unless the front matter asks for a curve. */
	readonly edgeStyle: EdgeStyle;
	/** The meaningful lines; the first is the header that names the diagram type. */
	readonly lines: ReadonlyArray<Line>;
}

const indentOf = (raw: string) => {
	let n = 0;
	for (const ch of raw) {
		if (ch === " ") n += 1;
		else if (ch === "\t") n += 4;
		else break;
	}
	return n;
};

/** Removes a `%%` comment that is not inside double quotes. */
const stripComment = (raw: string) => {
	let quoted = false;
	for (let i = 0; i < raw.length - 1; i++) {
		const ch = raw[i];
		if (ch === '"') quoted = !quoted;
		else if (!quoted && ch === "%" && raw[i + 1] === "%") return raw.slice(0, i);
	}
	return raw;
};

/** Mermaid's `curve` names that draw a smooth curve; the rest (`linear`, `step`…) draw smoothstep. */
const CURVED = new Set([
	"bezier",
	"basis",
	"bumpX",
	"bumpY",
	"cardinal",
	"catmullRom",
	"monotoneX",
	"monotoneY",
	"natural",
]);

const edgeStyleOf = (curve: string): EdgeStyle => (CURVED.has(curve) ? "bezier" : "smoothstep");

/** Splits source into lines, reading a `title:` from YAML front matter and skipping comments and `%%{init}%%` directives. */
export const scan = (source: string): Source => {
	const raw = source.replace(/\r\n?/g, "\n").split("\n");
	let start = 0;
	let title: string | undefined;
	let edgeStyle: EdgeStyle = "smoothstep";
	while (start < raw.length && raw[start]!.trim() === "") start++;
	if (raw[start]?.trim() === "---") {
		const end = raw.findIndex((line, i) => i > start && line.trim() === "---");
		if (end > start) {
			for (const line of raw.slice(start + 1, end)) {
				const m = /^\s*title:\s*(.*)$/.exec(line);
				if (m) title = unquote(m[1]!.trim());
				const c = /^\s*curve:\s*(.*)$/.exec(line);
				if (c) edgeStyle = edgeStyleOf(unquote(c[1]!.trim()));
			}
			start = end + 1;
		}
	}
	const lines: Line[] = [];
	for (let i = start; i < raw.length; i++) {
		const full = raw[i]!;
		if (/^\s*%%/.test(full)) continue;
		const stripped = stripComment(full);
		const text = stripped.trim();
		if (text === "") continue;
		const indent = indentOf(stripped);
		lines.push({
			text,
			number: i + 1,
			indent,
			column: stripped.length - stripped.trimStart().length + 1,
		});
	}
	return { title, edgeStyle, lines };
};

/** Removes one pair of surrounding double quotes or backticks (Markdown strings). */
export const unquote = (text: string) => {
	const m = /^"(.*)"$/s.exec(text) ?? /^`(.*)`$/s.exec(text);
	return m ? m[1]! : text;
};

/** A label as drawn: `<br>` becomes a line break, `#quot;`-style entities are decoded, other tags dropped. */
export const label = (text: string) =>
	unquote(text.trim())
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<[^>]+>/g, "")
		.replace(
			/#(quot|amp|lt|gt|nbsp|#?\w+);/g,
			(_, name: string) => ENTITIES[name] ?? decodeNumeric(name),
		)
		.replace(/`/g, "")
		.trim();

const ENTITIES: Record<string, string> = { quot: '"', amp: "&", lt: "<", gt: ">", nbsp: " " };

const decodeNumeric = (name: string) => {
	const code = name.startsWith("#") ? Number(name.slice(1)) : Number(name);
	return Number.isInteger(code) ? String.fromCodePoint(code) : `#${name};`;
};

/** Fails at a line, with the column counted from the start of the line's text. */
export const fail = (line: Line, message: string, offset = 0) =>
	Result.fail(new ParseError({ message, line: line.number, column: line.column + offset }));
