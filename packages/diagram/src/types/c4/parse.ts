import { Result, Schema } from "effect";

import { ParseError } from "../../errors.ts";
import { fail, label, type Line, type Source } from "../../source.ts";

const LEVELS = ["C4Context", "C4Container", "C4Component", "C4Dynamic", "C4Deployment"] as const;
export const Level = Schema.Literals(LEVELS);
export type Level = typeof Level.Type;

export const ElementKind = Schema.Literals(["person", "system", "container", "component"]);
export type ElementKind = typeof ElementKind.Type;

export const Variant = Schema.Literals(["plain", "db", "queue"]);
export type Variant = typeof Variant.Type;

export const BoundaryKind = Schema.Literals([
	"boundary",
	"enterprise",
	"system",
	"container",
	"node",
]);
export type BoundaryKind = typeof BoundaryKind.Type;

export const RelDirection = Schema.Literals(["forward", "back", "both"]);
export type RelDirection = typeof RelDirection.Type;

export class Element extends Schema.Class<Element>("Element")({
	alias: Schema.String,
	label: Schema.String,
	kind: ElementKind,
	variant: Variant,
	external: Schema.Boolean,
	technology: Schema.optionalKey(Schema.String),
	description: Schema.optionalKey(Schema.String),
	/** Alias of the enclosing boundary. */
	parent: Schema.optionalKey(Schema.String),
}) {}

export class Boundary extends Schema.Class<Boundary>("Boundary")({
	alias: Schema.String,
	label: Schema.String,
	kind: BoundaryKind,
	/** The type shown under the label, e.g. `[System]` or a deployment node's technology. */
	type: Schema.String,
	parent: Schema.optionalKey(Schema.String),
}) {}

export class Rel extends Schema.Class<Rel>("Rel")({
	from: Schema.String,
	to: Schema.String,
	label: Schema.String,
	technology: Schema.optionalKey(Schema.String),
	direction: RelDirection,
	/** Step number in a C4Dynamic diagram. */
	index: Schema.optionalKey(Schema.String),
}) {}

export class C4 extends Schema.TaggedClass<C4>()("C4", {
	title: Schema.optionalKey(Schema.String),
	level: Level,
	elements: Schema.Array(Element),
	boundaries: Schema.Array(Boundary),
	rels: Schema.Array(Rel),
}) {}

const ELEMENT = /^(Person|System|Container|Component)(Db|Queue)?(_Ext)?$/;
const BOUNDARY: Readonly<Record<string, { kind: BoundaryKind; type: string }>> = {
	Boundary: { kind: "boundary", type: "" },
	Enterprise_Boundary: { kind: "enterprise", type: "Enterprise" },
	System_Boundary: { kind: "system", type: "System" },
	Container_Boundary: { kind: "container", type: "Container" },
	Node: { kind: "node", type: "" },
	Node_L: { kind: "node", type: "" },
	Node_R: { kind: "node", type: "" },
	Deployment_Node: { kind: "node", type: "" },
};
const REL = /^(Rel|BiRel|Rel_Back|RelIndex|Rel_(?:U|Up|D|Down|L|Left|R|Right))$/;
const IGNORED =
	/^(UpdateElementStyle|UpdateRelStyle|UpdateBoundaryStyle|UpdateLayoutConfig|AddElementTag|AddRelTag|AddBoundaryTag|accTitle|accDescr)\b/;
const CALL = /^([A-Za-z_]+)\s*\((.*)\)\s*(\{)?$/;

/** Splits call arguments at commas outside quotes, dropping `$name=value` arguments. */
const args = (text: string) => {
	const out: string[] = [];
	let quoted = false;
	let start = 0;
	for (let i = 0; i <= text.length; i++) {
		const ch = text[i];
		if (ch === '"') quoted = !quoted;
		else if (ch === undefined || (!quoted && ch === ",")) {
			out.push(text.slice(start, i).trim());
			start = i + 1;
		}
	}
	return out.filter((a) => !a.startsWith("$")).map((a) => label(a));
};

const optional = <K extends string>(key: K, value: string | undefined) =>
	(value ? { [key]: value } : {}) as Partial<Record<K, string>>;

/** Parses the documented subset of Mermaid's C4 syntax: elements, nested boundaries and relationships. */
export const parse = (source: Source): Result.Result<C4, ParseError> => {
	const [header, ...body] = source.lines;
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	const level = LEVELS.find((l) => l === header.text);
	if (!level) return fail(header, `Expected one of ${LEVELS.join(", ")}`);

	let title = source.title;
	const elements: Element[] = [];
	const boundaries: Boundary[] = [];
	const rels: Array<{ line: Line; rel: Rel }> = [];
	const aliases = new Set<string>();
	const open: string[] = [];

	const declare = (line: Line, alias: string | undefined, what: string) => {
		if (!alias) return fail(line, `${what} needs an alias as its first argument`);
		if (aliases.has(alias))
			return fail(line, `"${alias}" is already declared`, line.text.indexOf(alias));
		aliases.add(alias);
		return Result.succeed(alias);
	};

	for (const line of body) {
		const text = line.text;
		if (IGNORED.test(text)) continue;
		const t = /^title\s+(.*)$/.exec(text);
		if (t) {
			title = label(t[1]!);
			continue;
		}
		if (text === "}") {
			if (!open.length) return fail(line, "`}` without an open boundary");
			open.pop();
			continue;
		}
		const call = CALL.exec(text);
		if (!call) return fail(line, `Expected an element, boundary or relationship, found "${text}"`);
		const [, name, inner, brace] = call;
		const a = args(inner!);
		const parent = open.at(-1);
		const inside = parent === undefined ? {} : { parent };

		const element = ELEMENT.exec(name!);
		if (element) {
			const r = declare(line, a[0], name!);
			if (Result.isFailure(r)) return Result.fail(r.failure);
			const kind = element[1]!.toLowerCase() as ElementKind;
			const hasTech = kind === "container" || kind === "component";
			elements.push(
				new Element({
					alias: r.success,
					label: a[1] ?? r.success,
					kind,
					variant: element[2] === "Db" ? "db" : element[2] === "Queue" ? "queue" : "plain",
					external: element[3] !== undefined,
					...optional("technology", hasTech ? a[2] : undefined),
					...optional("description", hasTech ? a[3] : a[2]),
					...inside,
				}),
			);
			if (brace) return fail(line, `${name} can't hold other elements`, text.lastIndexOf("{"));
			continue;
		}

		const boundary = BOUNDARY[name!];
		if (boundary) {
			if (!brace) return fail(line, `Expected "{" after ${name}(…)`, text.length);
			const r = declare(line, a[0], name!);
			if (Result.isFailure(r)) return Result.fail(r.failure);
			boundaries.push(
				new Boundary({
					alias: r.success,
					label: a[1] ?? r.success,
					kind: boundary.kind,
					type: a[2] || boundary.type,
					...inside,
				}),
			);
			open.push(r.success);
			continue;
		}

		if (REL.test(name!)) {
			const indexed = name === "RelIndex";
			const [index, from, to, lbl, tech] = indexed ? a : [undefined, ...a];
			if (!from || !to) return fail(line, `${name} needs a from and a to alias`);
			const back = name === "Rel_Back";
			rels.push({
				line,
				rel: new Rel({
					from,
					to,
					label: lbl ?? "",
					...optional("technology", tech),
					direction: name === "BiRel" ? "both" : back ? "back" : "forward",
					...optional("index", index),
				}),
			});
			continue;
		}

		return fail(line, `Unknown C4 statement "${name}"`);
	}
	if (open.length) {
		const last = body.at(-1)!;
		return fail(last, `Expected "}" to close boundary "${open.at(-1)}"`, last.text.length);
	}
	for (const { line, rel } of rels)
		for (const alias of [rel.from, rel.to])
			if (!elements.some((e) => e.alias === alias))
				return fail(
					line,
					`No element with alias "${alias}"`,
					Math.max(0, line.text.indexOf(alias)),
				);

	return Result.succeed(
		new C4({
			...(title !== undefined ? { title } : {}),
			level,
			elements,
			boundaries,
			rels: rels.map((r) => r.rel),
		}),
	);
};
