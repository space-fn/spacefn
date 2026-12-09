import { Result, Schema } from "effect";

import { ParseError } from "../../errors.ts";
import { fail, label, type Line, type Source, unquote } from "../../source.ts";
import { Direction } from "../flowchart/parse.ts";

/** How many rows one end of a relationship allows. */
export const Cardinality = Schema.Literals(["zero-one", "one", "zero-many", "one-many"]);
export type Cardinality = typeof Cardinality.Type;

export const Key = Schema.Literals(["PK", "FK", "UK"]);
export type Key = typeof Key.Type;

export class Attribute extends Schema.Class<Attribute>("Attribute")({
	type: Schema.String,
	name: Schema.String,
	keys: Schema.Array(Key),
	comment: Schema.String,
}) {}

export class Entity extends Schema.Class<Entity>("Entity")({
	id: Schema.String,
	label: Schema.String,
	attributes: Schema.Array(Attribute),
}) {}

export class Relationship extends Schema.Class<Relationship>("Relationship")({
	from: Schema.String,
	to: Schema.String,
	fromCardinality: Cardinality,
	toCardinality: Cardinality,
	identifying: Schema.Boolean,
	label: Schema.String,
}) {}

export class ErDiagram extends Schema.TaggedClass<ErDiagram>()("ErDiagram", {
	title: Schema.optionalKey(Schema.String),
	direction: Direction,
	entities: Schema.Array(Entity),
	relationships: Schema.Array(Relationship),
}) {}

const NAME = String.raw`[\p{L}\p{N}_-]+|"[^"]+"`;
const LEFT: Record<string, Cardinality> = {
	"|o": "zero-one",
	"||": "one",
	"}o": "zero-many",
	"}|": "one-many",
};
const RIGHT: Record<string, Cardinality> = {
	"o|": "zero-one",
	"||": "one",
	"o{": "zero-many",
	"|{": "one-many",
};
const RELATIONSHIP = new RegExp(
	String.raw`^(${NAME})\s*(\|o|\|\||\}o|\}\|)(--|\.\.)(o\||\|\||o\{|\|\{)\s*(${NAME})\s*:\s*(.+)$`,
	"u",
);
const ENTITY = new RegExp(
	String.raw`^(${NAME})\s*(?:\[\s*("[^"]*"|[^\]]*)\s*\])?\s*(\{)?\s*(\})?$`,
	"u",
);
const ATTRIBUTE =
	/^([\w\p{L}()[\],.-]+?)\s+([\w\p{L}*-]+)((?:\s+(?:PK|FK|UK)\s*(?:,\s*(?:PK|FK|UK))*)?)\s*(?:"([^"]*)")?$/u;
const IGNORED = /^(classDef|class|style|accTitle|accDescr)\b/;

interface Draft {
	label: string;
	attributes: Attribute[];
}

/** Parses the documented subset of Mermaid's `erDiagram` syntax. */
export const parse = (source: Source): Result.Result<ErDiagram, ParseError> => {
	const [header, ...body] = source.lines;
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	if (header.text !== "erDiagram") return fail(header, "Expected `erDiagram`");

	let direction: Direction = "TB";
	const entities = new Map<string, Draft>();
	const relationships: Relationship[] = [];
	let open: { id: string; line: Line } | undefined;

	const declare = (name: string) => {
		const id = unquote(name);
		let draft = entities.get(id);
		if (!draft) {
			draft = { label: id, attributes: [] };
			entities.set(id, draft);
		}
		return { id, draft };
	};

	for (const line of body) {
		const text = line.text;
		if (open) {
			if (text === "}") {
				open = undefined;
				continue;
			}
			const a = ATTRIBUTE.exec(text);
			if (!a)
				return fail(
					line,
					`Expected an attribute such as \`string name PK "comment"\`, found "${text.slice(0, 24)}"`,
				);
			const keys = (a[3] ?? "").split(/[\s,]+/).filter(Boolean) as Key[];
			entities
				.get(open.id)!
				.attributes.push(new Attribute({ type: a[1]!, name: a[2]!, keys, comment: a[4] ?? "" }));
			continue;
		}
		if (IGNORED.test(text)) continue;
		const dir = /^direction\s+(TB|TD|BT|LR|RL)$/.exec(text);
		if (dir) {
			direction = dir[1] === "TD" ? "TB" : (dir[1] as Direction);
			continue;
		}
		const rel = RELATIONSHIP.exec(text);
		if (rel) {
			const from = declare(rel[1]!).id;
			const to = declare(rel[5]!).id;
			relationships.push(
				new Relationship({
					from,
					to,
					fromCardinality: LEFT[rel[2]!]!,
					toCardinality: RIGHT[rel[4]!]!,
					identifying: rel[3] === "--",
					label: label(unquote(rel[6]!.trim())),
				}),
			);
			continue;
		}
		const ent = ENTITY.exec(text);
		if (ent) {
			const { id, draft } = declare(ent[1]!);
			if (ent[2] !== undefined) draft.label = label(ent[2]);
			if (ent[3] && !ent[4]) open = { id, line };
			continue;
		}
		return fail(
			line,
			`Expected an entity or a relationship such as A ||--o{ B : has, found "${text.slice(0, 24)}"`,
		);
	}
	if (open) return fail(open.line, `entity "${open.id}" has no closing \`}\``);

	return Result.succeed(
		new ErDiagram({
			...(source.title ? { title: source.title } : {}),
			direction,
			entities: [...entities].map(
				([id, d]) => new Entity({ id, label: d.label, attributes: d.attributes }),
			),
			relationships,
		}),
	);
};
