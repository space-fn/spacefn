import { Result, Schema } from "effect";

import { ParseError } from "../../errors.ts";
import { fail, label, type Line, type Source, unquote } from "../../source.ts";
import { Direction } from "../flowchart/parse.ts";

export const MemberKind = Schema.Literals(["plain", "static", "abstract"]);
export type MemberKind = typeof MemberKind.Type;

export class Member extends Schema.Class<Member>("Member")({
	text: Schema.String,
	kind: MemberKind,
}) {}

export class ClassNode extends Schema.Class<ClassNode>("ClassNode")({
	id: Schema.String,
	label: Schema.String,
	annotation: Schema.optionalKey(Schema.String),
	attributes: Schema.Array(Member),
	methods: Schema.Array(Member),
	namespace: Schema.optionalKey(Schema.String),
}) {}

/** What sits at one end of a relation. */
export const End = Schema.Literals(["none", "inheritance", "composition", "aggregation", "arrow"]);
export type End = typeof End.Type;

export class Relation extends Schema.Class<Relation>("Relation")({
	from: Schema.String,
	to: Schema.String,
	fromEnd: End,
	toEnd: End,
	dashed: Schema.Boolean,
	label: Schema.String,
	fromCardinality: Schema.String,
	toCardinality: Schema.String,
}) {}

export class ClassNote extends Schema.Class<ClassNote>("ClassNote")({
	text: Schema.String,
	for: Schema.optionalKey(Schema.String),
}) {}

export class ClassDiagram extends Schema.TaggedClass<ClassDiagram>()("ClassDiagram", {
	title: Schema.optionalKey(Schema.String),
	direction: Direction,
	classes: Schema.Array(ClassNode),
	relations: Schema.Array(Relation),
	notes: Schema.Array(ClassNote),
	namespaces: Schema.Array(Schema.String),
}) {}

const NAME = String.raw`[\p{L}\p{N}_.-]+(?:~[^~]+~)?`;
const RELATION = new RegExp(
	String.raw`^(${NAME})\s*(?:"([^"]*)"\s*)?(<\||\*|o|<)?(--|\.\.)(\|>|\*|o|>)?\s*(?:"([^"]*)"\s*)?(${NAME})\s*(?::\s*(.*))?$`,
	"u",
);
const CLASS = new RegExp(
	String.raw`^class\s+(${NAME})\s*(?:\[\s*("[^"]*"|[^\]]*)\s*\])?(?::::[\w-]+)?\s*(\{)?\s*(\})?$`,
	"u",
);
const MEMBER = new RegExp(String.raw`^(${NAME})\s*:\s*(.+)$`, "u");
const ANNOTATION = new RegExp(String.raw`^<<\s*([^>]+?)\s*>>\s*(${NAME})$`, "u");
const IGNORED = /^(classDef|cssClass|style|click|callback|link|accTitle|accDescr)\b/;

const endOf = (token: string | undefined): End =>
	token === "<|" || token === "|>"
		? "inheritance"
		: token === "*"
			? "composition"
			: token === "o"
				? "aggregation"
				: token === "<" || token === ">"
					? "arrow"
					: "none";

/** `Name~T~` is the class Name, shown as Name<T>. */
const idOf = (name: string) => name.replace(/~.*$/, "");
const generic = (name: string) => name.replace(/~([^~]+)~/, "<$1>").replace(/~([^~]+)~/g, "<$1>");

const member = (raw: string): Member => {
	const text = raw.trim().replace(/~([^~]+)~/g, "<$1>");
	// `$` marks a static member and `*` an abstract one, after a method's `)` or at the end.
	const m = /\)([$*])/.exec(text) ?? /([$*])$/.exec(text);
	if (!m) return new Member({ text, kind: "plain" });
	const at = m.index + m[0].length - 1;
	return new Member({
		text: (text.slice(0, at) + text.slice(at + 1)).trim(),
		kind: m[1] === "$" ? "static" : "abstract",
	});
};

interface Draft {
	label: string;
	annotation: string | undefined;
	attributes: Member[];
	methods: Member[];
	namespace: string | undefined;
}

/** Parses the documented subset of Mermaid's `classDiagram` syntax. */
export const parse = (source: Source): Result.Result<ClassDiagram, ParseError> => {
	const [header, ...body] = source.lines;
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	if (!/^classDiagram(-v2)?$/.test(header.text)) return fail(header, "Expected `classDiagram`");

	let direction: Direction = "TB";
	const classes = new Map<string, Draft>();
	const relations: Relation[] = [];
	const notes: ClassNote[] = [];
	const namespaces: string[] = [];
	let namespace: { name: string; line: Line } | undefined;
	let open: { id: string; line: Line } | undefined;

	const declare = (name: string, text?: string) => {
		const id = idOf(name);
		let draft = classes.get(id);
		if (!draft) {
			draft = {
				label: generic(name),
				annotation: undefined,
				attributes: [],
				methods: [],
				namespace: namespace?.name,
			};
			classes.set(id, draft);
		}
		if (text !== undefined) draft.label = text;
		else if (name !== id) draft.label = generic(name);
		return draft;
	};
	const addMember = (draft: Draft, raw: string) => {
		const ann = /^<<\s*(.+?)\s*>>$/.exec(raw);
		if (ann) draft.annotation = ann[1]!;
		else if (raw.includes("(")) draft.methods.push(member(raw));
		else draft.attributes.push(member(raw));
	};

	for (const line of body) {
		const text = line.text;
		if (open) {
			if (text === "}") {
				open = undefined;
				continue;
			}
			addMember(classes.get(open.id)!, text);
			continue;
		}
		if (IGNORED.test(text)) continue;
		const dir = /^direction\s+(TB|TD|BT|LR|RL)$/.exec(text);
		if (dir) {
			direction = dir[1] === "TD" ? "TB" : (dir[1] as Direction);
			continue;
		}
		const ns = /^namespace\s+([\p{L}\p{N}_.-]+)\s*\{$/u.exec(text);
		if (ns) {
			if (namespace) return fail(line, "Namespaces can't be nested");
			namespace = { name: ns[1]!, line };
			namespaces.push(ns[1]!);
			continue;
		}
		if (text === "}") {
			if (!namespace) return fail(line, "`}` without a matching `{`");
			namespace = undefined;
			continue;
		}
		const cls = CLASS.exec(text);
		if (cls) {
			const draft = declare(cls[1]!, cls[2] !== undefined ? label(cls[2]) : undefined);
			if (namespace && !draft.namespace) draft.namespace = namespace.name;
			if (cls[3] && !cls[4]) open = { id: idOf(cls[1]!), line };
			continue;
		}
		const ann = ANNOTATION.exec(text);
		if (ann) {
			declare(ann[2]!).annotation = ann[1]!;
			continue;
		}
		const note = /^note\s+(?:for\s+([\p{L}\p{N}_.-]+)\s+)?(".*")$/u.exec(text);
		if (note) {
			notes.push(new ClassNote({ text: label(note[2]!), ...(note[1] ? { for: note[1] } : {}) }));
			if (note[1]) declare(note[1]);
			continue;
		}
		const rel = RELATION.exec(text);
		if (rel) {
			declare(rel[1]!);
			declare(rel[7]!);
			relations.push(
				new Relation({
					from: idOf(rel[1]!),
					to: idOf(rel[7]!),
					fromEnd: endOf(rel[3]),
					toEnd: endOf(rel[5]),
					dashed: rel[4] === "..",
					label: rel[8] ? label(rel[8]) : "",
					fromCardinality: rel[2] ?? "",
					toCardinality: rel[6] ?? "",
				}),
			);
			continue;
		}
		const mem = MEMBER.exec(text);
		if (mem) {
			addMember(declare(mem[1]!), unquote(mem[2]!.trim()));
			continue;
		}
		return fail(
			line,
			`Expected a class, a member or a relation such as A <|-- B, found "${text.slice(0, 24)}"`,
		);
	}
	if (open) return fail(open.line, `class "${open.id}" has no closing \`}\``);
	if (namespace) return fail(namespace.line, `namespace "${namespace.name}" has no closing \`}\``);
	for (const n of notes) if (n.for && !classes.has(n.for)) declare(n.for);

	return Result.succeed(
		new ClassDiagram({
			...(source.title ? { title: source.title } : {}),
			direction,
			classes: [...classes].map(
				([id, d]) =>
					new ClassNode({
						id,
						label: d.label,
						attributes: d.attributes,
						methods: d.methods,
						...(d.annotation ? { annotation: d.annotation } : {}),
						...(d.namespace ? { namespace: d.namespace } : {}),
					}),
			),
			relations,
			notes,
			namespaces,
		}),
	);
};
