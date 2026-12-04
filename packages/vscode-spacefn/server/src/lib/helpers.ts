import { parseQueryFile } from "spacefn/internal/sql";
import { Position } from "vscode-languageserver";
import { TextDocument } from "vscode-languageserver-textdocument";

import { templateAt } from "./templates";
type Range = { start: number; end: number; contentStart: number };

const pick = (t: Range | null): Range | null =>
	t && { start: t.start, end: t.end, contentStart: t.contentStart };

export function findHtmlTemplateRange(text: string, offset: number): Range | null {
	return pick(templateAt(text, offset, ["html"]));
}

export function findCssTemplateRange(text: string, offset: number): Range | null {
	return pick(templateAt(text, offset, ["css"]));
}

export function findSqlTemplateRange(text: string, offset: number): Range | null {
	return pick(templateAt(text, offset, ["sql"]));
}
export function wordRangeAt(
	doc: TextDocument,
	position: Position,
	regex: RegExp,
): { start: Position; end: Position } | null {
	const text = doc.getText();
	const offset = doc.offsetAt(position);
	// expand left
	let start = offset;
	while (start > 0 && regex.test(text[start - 1]!)) start--;
	regex.lastIndex = 0;
	let end = offset;
	while (end < text.length && regex.test(text[end]!)) end++;
	regex.lastIndex = 0;
	if (start === end) return null;
	return { start: doc.positionAt(start), end: doc.positionAt(end) };
}

export function offsetToPosition(text: string, offset: number): Position {
	const before = text.slice(0, offset);
	const lines = before.split("\n");
	return { line: lines.length - 1, character: lines[lines.length - 1]!.length };
}

export interface SqlDiagnostic {
	severity: number;
	message: string;
}

export function validateSqlDirectives(text: string, file: string): SqlDiagnostic[] {
	const out: SqlDiagnostic[] = [];
	try {
		parseQueryFile(file, text);
	} catch (err) {
		out.push({ severity: 1, message: err instanceof Error ? err.message : String(err) });
	}
	return out;
}
