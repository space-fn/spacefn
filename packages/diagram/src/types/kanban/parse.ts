import { Result, Schema } from "effect";

import { ParseError } from "../../errors.ts";
import { fail, label, type Line, type Source, unquote } from "../../source.ts";

const PRIORITIES = ["Very High", "High", "Low", "Very Low"] as const;
export const Priority = Schema.Literals(PRIORITIES);
export type Priority = typeof Priority.Type;

export class Card extends Schema.Class<Card>("Card")({
	label: Schema.String,
	ticket: Schema.optionalKey(Schema.String),
	assigned: Schema.optionalKey(Schema.String),
	priority: Schema.optionalKey(Priority),
}) {}

export class Column extends Schema.Class<Column>("Column")({
	label: Schema.String,
	cards: Schema.Array(Card),
}) {}

export class Kanban extends Schema.TaggedClass<Kanban>()("Kanban", {
	title: Schema.optionalKey(Schema.String),
	columns: Schema.Array(Column),
}) {}

const KEYS = ["assigned", "ticket", "priority"] as const;
type Key = (typeof KEYS)[number];

/** Splits `a: 1, b: 'x, y'` on commas outside quotes. */
const splitPairs = (text: string) => {
	const parts: Array<{ text: string; at: number }> = [];
	let quote = "";
	let start = 0;
	for (let i = 0; i <= text.length; i++) {
		const ch = text[i];
		if (quote) {
			if (ch === quote) quote = "";
		} else if (ch === "'" || ch === '"') quote = ch;
		else if (ch === "," || i === text.length) {
			if (text.slice(start, i).trim()) parts.push({ text: text.slice(start, i), at: start });
			start = i + 1;
		}
	}
	return parts;
};

/** Reads `id[Label]@{ key: value }`, `[Label]` or a plain label. */
const node = (
	line: Line,
): Result.Result<{ label: string; meta: Partial<Record<Key, string>> }, ParseError> => {
	const text = line.text;
	let rest = text;
	let meta: Partial<Record<Key, string>> = {};
	const at = text.indexOf("@{");
	if (at >= 0) {
		if (!text.endsWith("}")) return fail(line, 'Expected "}" to close "@{"', text.length);
		rest = text.slice(0, at).trim();
		for (const pair of splitPairs(text.slice(at + 2, -1))) {
			const offset = at + 2 + pair.at + (pair.text.length - pair.text.trimStart().length);
			const m = /^\s*(\w+)\s*:\s*(.*?)\s*$/s.exec(pair.text);
			if (!m) return fail(line, `Expected key: value, found "${pair.text.trim()}"`, offset);
			const key = m[1]!;
			if (!(KEYS as ReadonlyArray<string>).includes(key))
				return fail(line, `Unknown key "${key}"; expected ${KEYS.join(", ")}`, offset);
			meta = { ...meta, [key]: unquote(m[2]!.replace(/^'(.*)'$/s, "$1")) };
		}
	}
	const open = /^[\p{L}\p{N}_-]*\[/u.exec(rest);
	if (open) {
		if (!rest.endsWith("]")) return fail(line, 'Expected "]" to close "["', rest.length);
		return Result.succeed({ label: label(rest.slice(open[0].length, -1)), meta });
	}
	return Result.succeed({ label: label(rest), meta });
};

/** Parses the documented subset of Mermaid's `kanban` syntax: columns at the outer indent, cards under them. */
export const parse = (source: Source): Result.Result<Kanban, ParseError> => {
	const [header, ...body] = source.lines;
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	if (header.text !== "kanban") return fail(header, "Expected `kanban`");

	const outer = Math.min(...body.map((l) => l.indent));
	const columns: Array<{ label: string; cards: Card[] }> = [];
	for (const line of body) {
		const r = node(line);
		if (Result.isFailure(r)) return Result.fail(r.failure);
		const { label: text, meta } = r.success;
		if (line.indent === outer) {
			if (Object.keys(meta).length) return fail(line, "Only cards take @{ … } metadata");
			columns.push({ label: text, cards: [] });
			continue;
		}
		const priority = meta.priority;
		if (priority !== undefined && !(PRIORITIES as ReadonlyArray<string>).includes(priority))
			return fail(
				line,
				`Unknown priority "${priority}"; expected ${PRIORITIES.join(", ")}`,
				line.text.indexOf(priority),
			);
		columns.at(-1)!.cards.push(
			new Card({
				label: text,
				...(meta.ticket !== undefined ? { ticket: meta.ticket } : {}),
				...(meta.assigned !== undefined ? { assigned: meta.assigned } : {}),
				...(priority !== undefined ? { priority: priority as Priority } : {}),
			}),
		);
	}
	if (!columns.length) return fail(header, "A kanban needs at least one column");

	return Result.succeed(
		new Kanban({
			...(source.title !== undefined ? { title: source.title } : {}),
			columns: columns.map((c) => new Column(c)),
		}),
	);
};
