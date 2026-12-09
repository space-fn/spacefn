import { Result, Schema } from "effect";

import { ParseError } from "../../errors.ts";
import { fail, label, type Source } from "../../source.ts";

export class Task extends Schema.Class<Task>("Task")({
	label: Schema.String,
	/** 1 (bad) to 5 (good). */
	score: Schema.Number,
	actors: Schema.Array(Schema.String),
}) {}

export class Section extends Schema.Class<Section>("Section")({
	/** Empty for tasks listed before any `section`. */
	label: Schema.String,
	tasks: Schema.Array(Task),
}) {}

export class Journey extends Schema.TaggedClass<Journey>()("Journey", {
	title: Schema.optionalKey(Schema.String),
	sections: Schema.Array(Section),
	/** Every actor, in order of first mention. */
	actors: Schema.Array(Schema.String),
}) {}

const IGNORED = /^(accTitle|accDescr)\b/;

/** Parses the documented subset of Mermaid's `journey` syntax. */
export const parse = (source: Source): Result.Result<Journey, ParseError> => {
	const [header, ...body] = source.lines;
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	if (header.text !== "journey") return fail(header, "Expected `journey`");

	let title = source.title;
	const sections: Array<{ label: string; tasks: Task[] }> = [];
	const actors = new Set<string>();

	for (const line of body) {
		const text = line.text;
		if (IGNORED.test(text)) continue;
		const t = /^title\s+(.*)$/.exec(text);
		if (t) {
			title = label(t[1]!);
			continue;
		}
		const s = /^section\s+(.*)$/.exec(text);
		if (s) {
			sections.push({ label: label(s[1]!), tasks: [] });
			continue;
		}
		const m = /^([^:]+):\s*([^:]*?)\s*(?::(.*))?$/.exec(text);
		if (!m)
			return fail(line, `Expected a task such as "Make tea: 5: Me", found "${text.slice(0, 20)}"`);
		const score = Number(m[2]);
		if (!/^\d$/.test(m[2]!) || score < 1 || score > 5)
			return fail(
				line,
				`Expected a score from 1 to 5, found "${m[2]}"`,
				text.indexOf(m[2]!, text.indexOf(":")),
			);
		const who = (m[3] ?? "")
			.split(",")
			.map((a) => a.trim())
			.filter(Boolean);
		for (const a of who) actors.add(a);
		if (!sections.length) sections.push({ label: "", tasks: [] });
		sections.at(-1)!.tasks.push(new Task({ label: label(m[1]!), score, actors: who }));
	}

	return Result.succeed(
		new Journey({
			...(title ? { title } : {}),
			sections: sections.map((s) => new Section(s)),
			actors: [...actors],
		}),
	);
};
