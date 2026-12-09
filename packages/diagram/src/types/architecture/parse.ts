import { Result, Schema } from "effect";

import { ParseError } from "../../errors.ts";
import { fail, label, type Line, type Source } from "../../source.ts";

const ICONS = ["cloud", "database", "disk", "internet", "server"] as const;
export const Icon = Schema.Literals(ICONS);
export type Icon = typeof Icon.Type;

export const Side = Schema.Literals(["L", "R", "T", "B"]);
export type Side = typeof Side.Type;

export const NodeKind = Schema.Literals(["service", "junction"]);
export type NodeKind = typeof NodeKind.Type;

export class Group extends Schema.Class<Group>("Group")({
	id: Schema.String,
	label: Schema.String,
	icon: Schema.optionalKey(Icon),
	parent: Schema.optionalKey(Schema.String),
}) {}

export class ArchNode extends Schema.Class<ArchNode>("ArchNode")({
	id: Schema.String,
	kind: NodeKind,
	label: Schema.String,
	icon: Schema.optionalKey(Icon),
	parent: Schema.optionalKey(Schema.String),
}) {}

export class End extends Schema.Class<End>("End")({
	id: Schema.String,
	side: Side,
	/** The edge attaches to the node's group rather than the node. */
	group: Schema.Boolean,
	arrow: Schema.Boolean,
}) {}

export class ArchEdge extends Schema.Class<ArchEdge>("ArchEdge")({
	from: End,
	to: End,
}) {}

export class Architecture extends Schema.TaggedClass<Architecture>()("Architecture", {
	title: Schema.optionalKey(Schema.String),
	groups: Schema.Array(Group),
	nodes: Schema.Array(ArchNode),
	edges: Schema.Array(ArchEdge),
}) {}

const ID = String.raw`[A-Za-z_][\w-]*`;
const DECL = new RegExp(
	String.raw`^(group|service)\s+(${ID})(?:\(([^)]*)\))?(?:\[([^\]]*)\])?(?:\s+in\s+(${ID}))?$`,
);
const JUNCTION = new RegExp(String.raw`^junction\s+(${ID})(?:\s+in\s+(${ID}))?$`);
const EDGE = new RegExp(
	String.raw`^(${ID})(\{group\})?\s*:\s*([LRTB])\s*(<?)--(>?)\s*([LRTB])\s*:\s*(${ID})(\{group\})?$`,
);

const iconOf = (line: Line, name: string | undefined) => {
	if (name === undefined) return Result.succeed({});
	const icon = ICONS.find((i) => i === name);
	if (!icon)
		return fail(
			line,
			`Unknown icon "${name}"; expected one of ${ICONS.join(", ")}`,
			line.text.indexOf(name),
		);
	return Result.succeed({ icon });
};

/** Parses Mermaid's `architecture-beta`: groups, services, junctions and side-to-side edges. */
export const parse = (source: Source): Result.Result<Architecture, ParseError> => {
	const [header, ...body] = source.lines;
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	if (header.text !== "architecture-beta") return fail(header, "Expected `architecture-beta`");

	let title = source.title;
	const groups: Group[] = [];
	const nodes: ArchNode[] = [];
	const edges: Array<{ line: Line; edge: ArchEdge }> = [];
	const parents: Array<{ line: Line; parent: string }> = [];
	const ids = new Set<string>();

	const declare = (line: Line, id: string) => {
		if (ids.has(id)) return fail(line, `"${id}" is already declared`, line.text.indexOf(id));
		ids.add(id);
		return Result.succeed(id);
	};

	for (const line of body) {
		const text = line.text;
		const t = /^title\s+(.*)$/.exec(text);
		if (t) {
			title = label(t[1]!);
			continue;
		}
		const decl = DECL.exec(text);
		const junction = decl ? null : JUNCTION.exec(text);
		if (decl || junction) {
			const id = decl ? decl[2]! : junction![1]!;
			const parent = decl ? decl[5] : junction![2];
			const r = declare(line, id);
			if (Result.isFailure(r)) return Result.fail(r.failure);
			const icon = iconOf(line, decl?.[3]);
			if (Result.isFailure(icon)) return Result.fail(icon.failure);
			const inside = parent === undefined ? {} : { parent };
			if (parent !== undefined) parents.push({ line, parent });
			const name = decl?.[4] !== undefined ? label(decl[4]) : junction ? "" : id;
			if (decl?.[1] === "group")
				groups.push(new Group({ id, label: name, ...icon.success, ...inside }));
			else
				nodes.push(
					new ArchNode({
						id,
						kind: junction ? "junction" : "service",
						label: name,
						...icon.success,
						...inside,
					}),
				);
			continue;
		}
		const edge = EDGE.exec(text);
		if (edge) {
			const [, a, aGroup, aSide, aArrow, bArrow, bSide, b, bGroup] = edge;
			edges.push({
				line,
				edge: new ArchEdge({
					from: new End({ id: a!, side: aSide as Side, group: !!aGroup, arrow: !!aArrow }),
					to: new End({ id: b!, side: bSide as Side, group: !!bGroup, arrow: !!bArrow }),
				}),
			});
			continue;
		}
		if (/^(group|service|junction)\b/.test(text))
			return fail(
				line,
				`Expected \`${text.split(/\s/)[0]} id(icon)[Label]\`, optionally followed by \`in group\``,
			);
		return fail(
			line,
			`Expected a group, service, junction or edge like "a:R -- L:b", found "${text}"`,
		);
	}

	for (const { line, parent } of parents)
		if (!groups.some((g) => g.id === parent))
			return fail(line, `No group with id "${parent}"`, line.text.lastIndexOf(parent));
	for (const { line, edge } of edges)
		for (const end of [edge.from, edge.to]) {
			const node = nodes.find((n) => n.id === end.id);
			const at = line.text.indexOf(end.id);
			if (!node) return fail(line, `No service or junction with id "${end.id}"`, at);
			if (end.group && node.parent === undefined)
				return fail(line, `"${end.id}" is not in a group, so it can't use {group}`, at);
		}

	return Result.succeed(
		new Architecture({
			...(title !== undefined ? { title } : {}),
			groups,
			nodes,
			edges: edges.map((e) => e.edge),
		}),
	);
};
