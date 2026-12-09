import { Result, Schema } from "effect";

import { ParseError } from "../../errors.ts";
import { fail, label, type Line, type Source } from "../../source.ts";

export const ParticipantKind = Schema.Literals(["participant", "actor"]);
export type ParticipantKind = typeof ParticipantKind.Type;

export class Participant extends Schema.Class<Participant>("Participant")({
	id: Schema.String,
	label: Schema.String,
	kind: ParticipantKind,
}) {}

export const Stroke = Schema.Literals(["solid", "dotted"]);
export type Stroke = typeof Stroke.Type;

/** `>>` arrow, `>` none, `x` cross, `)` open (async). */
export const Head = Schema.Literals(["arrow", "none", "cross", "open"]);
export type Head = typeof Head.Type;

export class Message extends Schema.TaggedClass<Message>()("Message", {
	from: Schema.String,
	to: Schema.String,
	text: Schema.String,
	stroke: Stroke,
	head: Head,
	/** The `autonumber` number, when numbering is on. */
	number: Schema.optionalKey(Schema.Number),
}) {}

export const Placement = Schema.Literals(["left", "right", "over"]);
export type Placement = typeof Placement.Type;

export class Note extends Schema.TaggedClass<Note>()("Note", {
	placement: Placement,
	/** One participant, or two for `over A,B`. */
	actors: Schema.Array(Schema.String),
	text: Schema.String,
}) {}

export class Activation extends Schema.TaggedClass<Activation>()("Activation", {
	actor: Schema.String,
	active: Schema.Boolean,
}) {}

export const BlockKind = Schema.Literals([
	"loop",
	"alt",
	"opt",
	"par",
	"critical",
	"break",
	"rect",
]);
export type BlockKind = typeof BlockKind.Type;

export class BlockStart extends Schema.TaggedClass<BlockStart>()("BlockStart", {
	kind: BlockKind,
	text: Schema.String,
}) {}

/** `else`, `and` or `option`: a new branch of the open block. */
export class BlockBranch extends Schema.TaggedClass<BlockBranch>()("BlockBranch", {
	text: Schema.String,
}) {}

export class BlockEnd extends Schema.TaggedClass<BlockEnd>()("BlockEnd", {}) {}

export const Event = Schema.Union([Message, Note, Activation, BlockStart, BlockBranch, BlockEnd]);
export type Event = typeof Event.Type;

export class Sequence extends Schema.TaggedClass<Sequence>()("Sequence", {
	title: Schema.optionalKey(Schema.String),
	participants: Schema.Array(Participant),
	/** In source order, so drawing walks down the page. */
	events: Schema.Array(Event),
}) {}

const ID = String.raw`[^\s:,;+\-<>()]+(?:-[^\s:,;+\-<>()]+)*`;
const PARTICIPANT = new RegExp(String.raw`^(participant|actor)\s+(${ID})(?:\s+as\s+(.+))?$`);
// Longest arrows first: `-->>` before `->>` before `-->` before `->`.
const MESSAGE = new RegExp(
	String.raw`^(${ID})\s*(-->>|->>|--x|-x|--\)|-\)|-->|->)\s*([+-]?)\s*(${ID})\s*:(.*)$`,
);
const NOTE = new RegExp(
	String.raw`^note\s+(left of|right of|over)\s+(${ID})(?:\s*,\s*(${ID}))?\s*:(.*)$`,
	"i",
);
const BRANCH: Record<string, ReadonlyArray<BlockKind>> = {
	else: ["alt"],
	and: ["par"],
	option: ["critical"],
};
const IGNORED = /^(accTitle|accDescr|links?|properties|details)\b/;

const headOf = (arrow: string): Head =>
	arrow.endsWith(">>")
		? "arrow"
		: arrow.endsWith("x")
			? "cross"
			: arrow.endsWith(")")
				? "open"
				: "none";

/** Parses the documented subset of Mermaid's `sequenceDiagram` syntax. */
export const parse = (source: Source): Result.Result<Sequence, ParseError> => {
	const [header, ...body] = source.lines;
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	if (header.text !== "sequenceDiagram") return fail(header, "Expected `sequenceDiagram`");

	const participants = new Map<string, Participant>();
	const events: Event[] = [];
	const blocks: Array<{ kind: BlockKind; line: Line }> = [];
	const active = new Map<string, number>();
	let title = source.title;
	let number: number | undefined;

	const use = (id: string) => {
		if (!participants.has(id))
			participants.set(id, new Participant({ id, label: id, kind: "participant" }));
	};
	const activate = (line: Line, actor: string, on: boolean) => {
		const depth = active.get(actor) ?? 0;
		if (!on && depth === 0) return fail(line, `${actor} is not active`);
		active.set(actor, depth + (on ? 1 : -1));
		events.push(new Activation({ actor, active: on }));
		return undefined;
	};

	for (const line of body) {
		const text = line.text.replace(/;$/, "");
		if (IGNORED.test(text)) continue;

		const t = /^title\s*:?\s*(.*)$/.exec(text);
		if (t) {
			title = label(t[1]!);
			continue;
		}
		const auto = /^autonumber(?:\s+(\d+)(?:\s+\d+)?)?$/.exec(text);
		if (auto) {
			number = Number(auto[1] ?? 1);
			continue;
		}
		const p = PARTICIPANT.exec(text);
		if (p) {
			const [, kind, id, alias] = p;
			if (participants.has(id!) && events.some((e) => e._tag === "Message"))
				return fail(line, `${id} is already used; declare participants before their messages`);
			participants.set(
				id!,
				new Participant({
					id: id!,
					label: alias ? label(alias) : id!,
					kind: kind as ParticipantKind,
				}),
			);
			continue;
		}
		const m = MESSAGE.exec(text);
		if (m) {
			const [, from, arrow, mark, to, msg] = m;
			use(from!);
			use(to!);
			events.push(
				new Message({
					from: from!,
					to: to!,
					text: label(msg!),
					stroke: arrow!.startsWith("--") ? "dotted" : "solid",
					head: headOf(arrow!),
					...(number !== undefined ? { number: number++ } : {}),
				}),
			);
			// `+` activates the receiver; `-` deactivates the sender.
			const r =
				mark === "+"
					? activate(line, to!, true)
					: mark === "-"
						? activate(line, from!, false)
						: undefined;
			if (r) return r;
			continue;
		}
		const n = NOTE.exec(text);
		if (n) {
			const [, where, a, b, msg] = n;
			const placement = where!.toLowerCase().split(" ")[0] as Placement;
			if (b && placement !== "over")
				return fail(line, "Only `Note over` can span two participants");
			use(a!);
			if (b) use(b);
			events.push(new Note({ placement, actors: b ? [a!, b] : [a!], text: label(msg!) }));
			continue;
		}
		const act = new RegExp(String.raw`^(activate|deactivate)\s+(${ID})$`).exec(text);
		if (act) {
			use(act[2]!);
			const r = activate(line, act[2]!, act[1] === "activate");
			if (r) return r;
			continue;
		}
		const start = /^(loop|alt|opt|par|critical|break|rect)\b\s*(.*)$/.exec(text);
		if (start) {
			const kind = start[1] as BlockKind;
			blocks.push({ kind, line });
			// `rect rgb(…)` only colours a region; keep its nesting, drop its colour.
			events.push(new BlockStart({ kind, text: kind === "rect" ? "" : label(start[2]!) }));
			continue;
		}
		const branch = /^(else|and|option)\b\s*(.*)$/.exec(text);
		if (branch) {
			const open = blocks.at(-1);
			const allowed = BRANCH[branch[1]!]!;
			if (!open || !allowed.includes(open.kind))
				return fail(line, `\`${branch[1]}\` belongs inside \`${allowed[0]}\``);
			events.push(new BlockBranch({ text: label(branch[2]!) }));
			continue;
		}
		if (text === "end") {
			if (!blocks.pop()) return fail(line, "`end` without a matching block");
			events.push(new BlockEnd());
			continue;
		}
		if (/^(box|create|destroy)\b/.test(text))
			return fail(line, `\`${text.split(/\s/)[0]}\` isn't supported`);
		return fail(line, `Expected a message such as A->>B: text, found "${text.slice(0, 20)}"`);
	}
	const open = blocks.at(-1);
	if (open) return fail(open.line, `\`${open.kind}\` has no \`end\``);

	return Result.succeed(
		new Sequence({
			...(title ? { title } : {}),
			participants: [...participants.values()],
			events,
		}),
	);
};
