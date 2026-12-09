import { Result, Schema } from "effect";

import { ParseError } from "../../errors.ts";
import { fail, label, type Line, type Source } from "../../source.ts";
import { dateParser, duration, TickUnits } from "./time.ts";

export class Task extends Schema.Class<Task>("Task")({
	label: Schema.String,
	id: Schema.optionalKey(Schema.String),
	/** UTC milliseconds. */
	start: Schema.Number,
	end: Schema.Number,
	done: Schema.Boolean,
	active: Schema.Boolean,
	crit: Schema.Boolean,
	milestone: Schema.Boolean,
}) {}

export class Section extends Schema.Class<Section>("Section")({
	/** Empty for tasks listed before any `section`. */
	label: Schema.String,
	tasks: Schema.Array(Task),
}) {}

export class TickInterval extends Schema.Class<TickInterval>("TickInterval")({
	count: Schema.Number,
	unit: Schema.Literals(TickUnits),
}) {}

export class Gantt extends Schema.TaggedClass<Gantt>()("Gantt", {
	title: Schema.optionalKey(Schema.String),
	/** strftime pattern for axis labels. */
	axisFormat: Schema.String,
	tickInterval: Schema.optionalKey(TickInterval),
	sections: Schema.Array(Section),
}) {}

const IGNORED = /^(accTitle|accDescr|todayMarker|displayMode|click|topAxis|weekend)\b/;
const UNSUPPORTED = /^(excludes|includes|weekday)\b/;
const TAGS = new Set(["done", "active", "crit", "milestone"]);
const DAY = 86_400_000;

/** Parses the documented subset of Mermaid's `gantt` syntax. Dates are read as UTC. */
export const parse = (source: Source): Result.Result<Gantt, ParseError> => {
	const [header, ...body] = source.lines;
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	if (header.text !== "gantt") return fail(header, "Expected `gantt`");

	let title = source.title;
	let readDate = dateParser("YYYY-MM-DD")!;
	let axisFormat = "%Y-%m-%d";
	let tickInterval: TickInterval | undefined;
	let inclusive = false;
	const sections: Array<{ label: string; tasks: Task[] }> = [];
	const byId = new Map<string, Task>();
	let previous: Task | undefined;

	/** Reads one task's fields, or the error message and where in the line it starts. */
	const task = (line: Line, name: string, data: string): Task | [string, number] => {
		const at = (field: string) => line.text.indexOf(field, line.text.indexOf(":"));
		const fields = data.split(",").map((f) => f.trim());
		const tags = new Set<string>();
		while (fields.length > 1 && TAGS.has(fields[0]!)) tags.add(fields.shift()!);
		if (fields.length === 1 && TAGS.has(fields[0]!)) tags.add(fields.shift()!);
		if (fields.length < 1 || fields.length > 3 || fields.some((f) => !f))
			return ['Expected a task such as "Write: a1, 2024-01-01, 3d"', 0];
		const id = fields.length === 3 ? fields.shift() : undefined;
		const [startText, endText] = fields.length === 2 ? fields : [undefined, fields[0]!];

		let start: number;
		if (startText === undefined) {
			if (!previous) return ["The first task needs a start date", at(endText)];
			start = previous.end;
		} else if (startText.startsWith("after ")) {
			const ids = startText.slice(6).trim().split(/\s+/);
			const missing = ids.find((i) => !byId.has(i));
			if (missing) return [`No task with id "${missing}" before this line`, at(startText)];
			start = Math.max(...ids.map((i) => byId.get(i)!.end));
		} else {
			const date = readDate(startText);
			if (date === undefined)
				return [`Expected a start date or "after id", found "${startText}"`, at(startText)];
			start = date;
		}

		let end: number;
		const span = duration(endText);
		if (span !== undefined) end = start + span;
		else if (endText.startsWith("until ")) {
			const target = byId.get(endText.slice(6).trim());
			if (!target)
				return [`No task with id "${endText.slice(6).trim()}" before this line`, at(endText)];
			end = target.start;
		} else {
			const date = readDate(endText);
			if (date === undefined)
				return [`Expected an end date or a duration such as 3d, found "${endText}"`, at(endText)];
			end = date + (inclusive ? DAY : 0);
		}
		if (end < start) return ["The task ends before it starts", at(endText)];

		return new Task({
			label: label(name),
			...(id !== undefined && { id }),
			start,
			end,
			done: tags.has("done"),
			active: tags.has("active"),
			crit: tags.has("crit"),
			milestone: tags.has("milestone"),
		});
	};

	for (const line of body) {
		const text = line.text;
		if (IGNORED.test(text)) continue;
		const unsupported = UNSUPPORTED.exec(text);
		if (unsupported) return fail(line, `\`${unsupported[1]}\` isn't supported`);
		let m: RegExpExecArray | null;
		if ((m = /^title\s+(.*)$/.exec(text))) title = label(m[1]!);
		else if ((m = /^dateFormat\s+(.*)$/.exec(text))) {
			const parser = dateParser(m[1]!.trim());
			if (!parser)
				return fail(
					line,
					"A dateFormat may use only YYYY, MM, DD, HH, mm and ss",
					text.indexOf(m[1]!),
				);
			readDate = parser;
		} else if ((m = /^axisFormat\s+(.*)$/.exec(text))) axisFormat = m[1]!.trim();
		else if ((m = /^tickInterval\s+(.*)$/.exec(text))) {
			const t = /^(\d+)(millisecond|second|minute|hour|day|week|month)$/.exec(m[1]!.trim());
			if (!t || Number(t[1]) < 1)
				return fail(
					line,
					`Expected an interval such as 1week, found "${m[1]}"`,
					text.indexOf(m[1]!),
				);
			tickInterval = new TickInterval({ count: Number(t[1]), unit: t[2] as TickInterval["unit"] });
		} else if (text === "inclusiveEndDates") inclusive = true;
		else if ((m = /^section\s+(.*)$/.exec(text))) sections.push({ label: label(m[1]!), tasks: [] });
		else if ((m = /^([^:]+):(.*)$/.exec(text))) {
			const t = task(line, m[1]!, m[2]!);
			if (Array.isArray(t)) return fail(line, t[0], Math.max(t[1], 0));
			if (t.id !== undefined) byId.set(t.id, t);
			previous = t;
			if (!sections.length) sections.push({ label: "", tasks: [] });
			sections.at(-1)!.tasks.push(t);
		} else
			return fail(
				line,
				`Expected a task such as "Write: a1, 2024-01-01, 3d", found "${text.slice(0, 30)}"`,
			);
	}

	return Result.succeed(
		new Gantt({
			...(title !== undefined && { title }),
			axisFormat,
			...(tickInterval && { tickInterval }),
			sections: sections.map((s) => new Section(s)),
		}),
	);
};
