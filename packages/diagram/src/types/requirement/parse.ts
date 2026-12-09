import { Result, Schema } from "effect";

import { ParseError } from "../../errors.ts";
import { fail, label, type Line, type Source, unquote } from "../../source.ts";
import { Direction } from "../flowchart/parse.ts";

export const RequirementKind = Schema.Literals([
	"requirement",
	"functionalRequirement",
	"interfaceRequirement",
	"performanceRequirement",
	"physicalRequirement",
	"designConstraint",
]);
export type RequirementKind = typeof RequirementKind.Type;

export const Risk = Schema.Literals(["low", "medium", "high"]);
export const VerifyMethod = Schema.Literals(["analysis", "inspection", "test", "demonstration"]);

export class Requirement extends Schema.Class<Requirement>("Requirement")({
	name: Schema.String,
	kind: RequirementKind,
	id: Schema.String,
	text: Schema.String,
	risk: Schema.optionalKey(Risk),
	verifyMethod: Schema.optionalKey(VerifyMethod),
}) {}

export class Element extends Schema.Class<Element>("Element")({
	name: Schema.String,
	type: Schema.String,
	docRef: Schema.String,
}) {}

export const RelationKind = Schema.Literals([
	"contains",
	"copies",
	"derives",
	"satisfies",
	"verifies",
	"refines",
	"traces",
]);
export type RelationKind = typeof RelationKind.Type;

export class Link extends Schema.Class<Link>("Link")({
	from: Schema.String,
	to: Schema.String,
	kind: RelationKind,
}) {}

export class RequirementDiagram extends Schema.TaggedClass<RequirementDiagram>()(
	"RequirementDiagram",
	{
		title: Schema.optionalKey(Schema.String),
		direction: Direction,
		requirements: Schema.Array(Requirement),
		elements: Schema.Array(Element),
		links: Schema.Array(Link),
	},
) {}

const NAME = String.raw`[\p{L}\p{N}_.-]+|"[^"]+"`;
const KINDS = RequirementKind.literals.join("|");
const BLOCK = new RegExp(String.raw`^(${KINDS}|element)\s+(${NAME})\s*\{$`, "u");
const RELATIONS = RelationKind.literals.join("|");
const FORWARD = new RegExp(String.raw`^(${NAME})\s*-\s*(${RELATIONS})\s*->\s*(${NAME})$`, "u");
const BACKWARD = new RegExp(String.raw`^(${NAME})\s*<-\s*(${RELATIONS})\s*-\s*(${NAME})$`, "u");
const FIELD = /^(\w+)\s*:\s*(.*)$/;
const IGNORED = /^(classDef|class|style|accTitle|accDescr)\b/;

const lower = (s: string) => unquote(s.trim()).toLowerCase();

/** Parses the documented subset of Mermaid's `requirementDiagram` syntax. */
export const parse = (source: Source): Result.Result<RequirementDiagram, ParseError> => {
	const [header, ...body] = source.lines;
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	if (header.text !== "requirementDiagram") return fail(header, "Expected `requirementDiagram`");

	let direction: Direction = "TB";
	const requirements: Requirement[] = [];
	const elements: Element[] = [];
	const links: Link[] = [];

	for (let i = 0; i < body.length; i++) {
		const line = body[i]!;
		const text = line.text;
		if (IGNORED.test(text)) continue;
		const dir = /^direction\s+(TB|TD|BT|LR|RL)$/.exec(text);
		if (dir) {
			direction = dir[1] === "TD" ? "TB" : (dir[1] as Direction);
			continue;
		}
		const block = BLOCK.exec(text);
		if (block) {
			const fields = new Map<string, { value: string; line: Line }>();
			let j = i + 1;
			for (; j < body.length && body[j]!.text !== "}"; j++) {
				const f = FIELD.exec(body[j]!.text);
				if (!f)
					return fail(
						body[j]!,
						`Expected a field such as \`id: 1\`, found "${body[j]!.text.slice(0, 24)}"`,
					);
				fields.set(f[1]!.toLowerCase(), { value: unquote(f[2]!.trim()), line: body[j]! });
			}
			if (j === body.length) return fail(line, `"${unquote(block[2]!)}" has no closing \`}\``);
			i = j;
			const name = unquote(block[2]!);
			if (block[1] === "element") {
				for (const [key, f] of fields)
					if (key !== "type" && key !== "docref")
						return fail(f.line, "An element has only `type` and `docref`");
				elements.push(
					new Element({
						name,
						type: fields.get("type")?.value ?? "",
						docRef: fields.get("docref")?.value ?? "",
					}),
				);
				continue;
			}
			for (const [key, f] of fields)
				if (!["id", "text", "risk", "verifymethod"].includes(key))
					return fail(f.line, "A requirement has only `id`, `text`, `risk` and `verifymethod`");
			const risk = fields.get("risk");
			if (risk && !Risk.literals.includes(lower(risk.value) as never))
				return fail(risk.line, "risk is one of Low, Medium or High");
			const verify = fields.get("verifymethod");
			if (verify && !VerifyMethod.literals.includes(lower(verify.value) as never))
				return fail(
					verify.line,
					"verifymethod is one of Analysis, Inspection, Test or Demonstration",
				);
			requirements.push(
				new Requirement({
					name,
					kind: block[1] as RequirementKind,
					id: fields.get("id")?.value ?? "",
					text: label(fields.get("text")?.value ?? ""),
					...(risk ? { risk: lower(risk.value) as typeof Risk.Type } : {}),
					...(verify ? { verifyMethod: lower(verify.value) as typeof VerifyMethod.Type } : {}),
				}),
			);
			continue;
		}
		const fwd = FORWARD.exec(text);
		if (fwd) {
			links.push(
				new Link({ from: unquote(fwd[1]!), to: unquote(fwd[3]!), kind: fwd[2] as RelationKind }),
			);
			continue;
		}
		const back = BACKWARD.exec(text);
		if (back) {
			links.push(
				new Link({ from: unquote(back[3]!), to: unquote(back[1]!), kind: back[2] as RelationKind }),
			);
			continue;
		}
		return fail(
			line,
			`Expected a requirement, an element or a link such as a - satisfies -> b, found "${text.slice(0, 24)}"`,
		);
	}

	const names = new Set([...requirements.map((r) => r.name), ...elements.map((e) => e.name)]);
	for (const link of links) {
		for (const end of [link.from, link.to])
			if (!names.has(end)) {
				const line = body.find(
					(l) => l.text.includes(end) && (FORWARD.test(l.text) || BACKWARD.test(l.text)),
				);
				return fail(line ?? header, `"${end}" isn't a requirement or element in this diagram`);
			}
	}

	return Result.succeed(
		new RequirementDiagram({
			...(source.title ? { title: source.title } : {}),
			direction,
			requirements,
			elements,
			links,
		}),
	);
};
