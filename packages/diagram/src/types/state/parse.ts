import { Result, Schema } from "effect";

import { ParseError } from "../../errors.ts";
import { fail, label, type Line, type Source, unquote } from "../../source.ts";
import { Direction } from "../flowchart/parse.ts";

export const StateKind = Schema.Literals(["state", "start", "end", "fork", "join", "choice"]);
export type StateKind = typeof StateKind.Type;

export class State extends Schema.Class<State>("State")({
	id: Schema.String,
	kind: StateKind,
	label: Schema.String,
	/** Lines added with `Id : text`. */
	description: Schema.Array(Schema.String),
	/** The composite state it sits in. */
	parent: Schema.optionalKey(Schema.String),
	/** Whether it holds other states. */
	composite: Schema.Boolean,
}) {}

export class Transition extends Schema.Class<Transition>("Transition")({
	from: Schema.String,
	to: Schema.String,
	label: Schema.String,
}) {}

export const NoteSide = Schema.Literals(["left", "right"]);
export type NoteSide = typeof NoteSide.Type;

export class StateNote extends Schema.Class<StateNote>("StateNote")({
	text: Schema.String,
	for: Schema.String,
	side: NoteSide,
}) {}

export class StateDiagram extends Schema.TaggedClass<StateDiagram>()("StateDiagram", {
	title: Schema.optionalKey(Schema.String),
	direction: Direction,
	states: Schema.Array(State),
	transitions: Schema.Array(Transition),
	notes: Schema.Array(StateNote),
}) {}

const ID = String.raw`[\p{L}\p{N}_.-]+`;
/** A state reference: an id, `[*]`, with an optional `:::class` dropped. */
const REF = String.raw`(\[\*\]|${ID})(?::::[\w-]+)?`;
const TRANSITION = new RegExp(String.raw`^${REF}\s*-->\s*${REF}\s*(?::\s*(.*))?$`, "u");
const DESCRIPTION = new RegExp(String.raw`^(${ID})\s*:\s*(.+)$`, "u");
const IGNORED = /^(classDef|class|style|click|accTitle|accDescr)\b/;

interface Draft {
	kind: StateKind;
	label: string;
	description: string[];
	parent: string | undefined;
	composite: boolean;
}

/** Parses the documented subset of Mermaid's `stateDiagram-v2` syntax. */
export const parse = (source: Source): Result.Result<StateDiagram, ParseError> => {
	const [header, ...body] = source.lines;
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	if (!/^stateDiagram(-v2)?$/.test(header.text)) return fail(header, "Expected `stateDiagram-v2`");

	let direction: Direction = "TB";
	const states = new Map<string, Draft>();
	const transitions: Transition[] = [];
	const notes: StateNote[] = [];
	const scopes: { id: string; line: Line }[] = [];
	const scope = () => scopes.at(-1)?.id;

	const declare = (id: string, kind: StateKind = "state") => {
		let draft = states.get(id);
		if (!draft) {
			draft = { kind, label: id, description: [], parent: scope(), composite: false };
			states.set(id, draft);
		} else if (kind !== "state") draft.kind = kind;
		return draft;
	};
	/** `[*]` is the start of the current scope as a source and its end as a target. */
	const ref = (token: string, asTarget: boolean) => {
		if (token !== "[*]") {
			declare(token);
			return token;
		}
		const kind = asTarget ? "end" : "start";
		const id = `${scope() ?? ""}[*]${kind}`;
		const draft = declare(id, kind);
		draft.label = "";
		return id;
	};

	for (let i = 0; i < body.length; i++) {
		const line = body[i]!;
		const text = line.text;
		if (IGNORED.test(text)) continue;
		const dir = /^direction\s+(TB|TD|BT|LR|RL)$/.exec(text);
		if (dir) {
			if (!scope()) direction = dir[1] === "TD" ? "TB" : (dir[1] as Direction);
			continue;
		}
		if (text === "}") {
			if (!scopes.pop()) return fail(line, "`}` without a matching `{`");
			continue;
		}
		if (text === "--")
			return fail(
				line,
				"Concurrent regions (`--`) aren't supported; draw them as separate composite states",
			);
		const st = new RegExp(
			String.raw`^state\s+(?:(".*?")\s+as\s+)?(${ID})\s*(?:<<(fork|join|choice)>>)?\s*(\{)?$`,
			"u",
		).exec(text);
		if (st) {
			const draft = declare(st[2]!, (st[3] as StateKind | undefined) ?? "state");
			if (st[1]) draft.label = label(st[1]);
			if (st[4]) {
				draft.composite = true;
				scopes.push({ id: st[2]!, line });
			}
			continue;
		}
		const alias = new RegExp(String.raw`^state\s+(${ID})\s+as\s+(".*?")$`, "u").exec(text);
		if (alias) {
			declare(alias[1]!).label = label(alias[2]!);
			continue;
		}
		const note = new RegExp(
			String.raw`^note\s+(left|right)\s+of\s+(${ID})\s*(?::\s*(.*))?$`,
			"u",
		).exec(text);
		if (note) {
			let content = note[3];
			if (content === undefined) {
				const lines: string[] = [];
				let j = i + 1;
				for (; j < body.length && body[j]!.text !== "end note"; j++) lines.push(body[j]!.text);
				if (j === body.length) return fail(line, "The note has no `end note`");
				content = lines.join("\n");
				i = j;
			}
			declare(note[2]!);
			notes.push(new StateNote({ text: label(content), for: note[2]!, side: note[1] as NoteSide }));
			continue;
		}
		const tr = TRANSITION.exec(text);
		if (tr) {
			const from = ref(tr[1]!, false);
			const to = ref(tr[2]!, true);
			transitions.push(new Transition({ from, to, label: tr[3] ? label(tr[3]) : "" }));
			continue;
		}
		const desc = DESCRIPTION.exec(text);
		if (desc) {
			declare(desc[1]!).description.push(label(unquote(desc[2]!.trim())));
			continue;
		}
		const bare = new RegExp(String.raw`^${REF}$`, "u").exec(text);
		if (bare && bare[1] !== "[*]") {
			declare(bare[1]!);
			continue;
		}
		return fail(
			line,
			`Expected a state, a transition such as A --> B, or a note, found "${text.slice(0, 24)}"`,
		);
	}
	const open = scopes.at(-1);
	if (open) return fail(open.line, `state "${open.id}" has no closing \`}\``);

	return Result.succeed(
		new StateDiagram({
			...(source.title ? { title: source.title } : {}),
			direction,
			states: [...states].map(
				([id, d]) =>
					new State({
						id,
						kind: d.kind,
						label: d.label,
						description: d.description,
						composite: d.composite,
						...(d.parent ? { parent: d.parent } : {}),
					}),
			),
			transitions,
			notes,
		}),
	);
};
