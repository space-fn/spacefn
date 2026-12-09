import { Result, Schema } from "effect";

import { ParseError } from "../../errors.ts";
import { fail, type Line, type Source, unquote } from "../../source.ts";

export const Direction = Schema.Literals(["LR", "TB", "BT"]);
export type Direction = typeof Direction.Type;

export const CommitType = Schema.Literals(["normal", "reverse", "highlight"]);
export type CommitType = typeof CommitType.Type;

export const CommitKind = Schema.Literals(["commit", "merge", "cherry-pick"]);
export type CommitKind = typeof CommitKind.Type;

export class Commit extends Schema.Class<Commit>("Commit")({
	id: Schema.String,
	/** The id as written, or "" when it was generated. */
	label: Schema.String,
	branch: Schema.String,
	parents: Schema.Array(Schema.String),
	kind: CommitKind,
	type: CommitType,
	tag: Schema.optionalKey(Schema.String),
	/** For a cherry-pick, the commit it copies. */
	source: Schema.optionalKey(Schema.String),
}) {}

export class Branch extends Schema.Class<Branch>("Branch")({
	name: Schema.String,
	order: Schema.Number,
}) {}

export class GitGraph extends Schema.TaggedClass<GitGraph>()("GitGraph", {
	title: Schema.optionalKey(Schema.String),
	direction: Direction,
	/** In the order they were made. */
	commits: Schema.Array(Commit),
	/** Sorted by their lane order. */
	branches: Schema.Array(Branch),
}) {}

const MAIN = "main";
const NAME = /^("[^"]+"|[^\s"]+)/;
const ATTR = /^(\w+):\s*("[^"]*"|[^\s"]+)/;
const TYPES: Record<string, CommitType> = {
	NORMAL: "normal",
	REVERSE: "reverse",
	HIGHLIGHT: "highlight",
};

type Attrs = Partial<Record<"id" | "type" | "tag" | "msg" | "order" | "parent", string>>;

/** Reads `key: value` pairs after a command, allowing only the given keys. */
const attrs = (
	line: Line,
	text: string,
	offset: number,
	allowed: ReadonlyArray<keyof Attrs>,
): Result.Result<Attrs, ParseError> => {
	const out: Attrs = {};
	let pos = 0;
	for (;;) {
		while (text[pos] === " " || text[pos] === "\t") pos++;
		if (pos >= text.length) return Result.succeed(out);
		const m = ATTR.exec(text.slice(pos));
		if (!m) return fail(line, `Expected key: value, found "${text.slice(pos)}"`, offset + pos);
		const key = m[1] as keyof Attrs;
		if (!allowed.includes(key))
			return fail(line, `Unknown attribute "${key}"; expected ${allowed.join(", ")}`, offset + pos);
		out[key] = unquote(m[2]!);
		pos += m[0].length;
	}
};

/** Parses the documented subset of Mermaid's `gitGraph` syntax. */
export const parse = (source: Source): Result.Result<GitGraph, ParseError> => {
	const [header, ...body] = source.lines;
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	const head = /^gitGraph(?:\s+(LR|TB|BT))?\s*:?\s*$/.exec(header.text);
	if (!head) return fail(header, "Expected `gitGraph` optionally followed by LR, TB or BT");

	const commits: Commit[] = [];
	const ids = new Set<string>();
	const branches = new Map<string, { order: number | undefined; index: number }>([
		[MAIN, { order: undefined, index: 0 }],
	]);
	const heads = new Map<string, string | undefined>([[MAIN, undefined]]);
	let current = MAIN;

	const add = (
		line: Line,
		at: number,
		a: Attrs,
		kind: CommitKind,
		parents: string[],
		source?: string,
	): Result.Result<void, ParseError> => {
		const id = a.id ?? `${commits.length}`;
		if (ids.has(id)) return fail(line, `Commit id "${id}" is already used`, at);
		const type = a.type === undefined ? "normal" : TYPES[a.type];
		if (!type) return fail(line, `Commit type must be NORMAL, REVERSE or HIGHLIGHT`, at);
		ids.add(id);
		commits.push(
			new Commit({
				id,
				label: a.id ?? "",
				branch: current,
				parents,
				kind,
				type,
				...(a.tag !== undefined ? { tag: a.tag } : {}),
				...(source !== undefined ? { source } : {}),
			}),
		);
		heads.set(current, id);
		return Result.succeed(undefined);
	};

	for (const line of body) {
		const text = line.text;
		if (/^(accTitle|accDescr)\b/.test(text)) continue;
		const cmd = /^(commit|branch|checkout|switch|merge|cherry-pick)\b\s*/.exec(text);
		if (!cmd) return fail(line, `Expected commit, branch, checkout, merge or cherry-pick`);
		const rest = text.slice(cmd[0].length);
		const at = cmd[0].length;
		const parent = heads.get(current);

		if (cmd[1] === "commit") {
			const a = attrs(line, rest, at, ["id", "type", "tag", "msg"]);
			if (Result.isFailure(a)) return Result.fail(a.failure);
			const r = add(line, 0, a.success, "commit", parent ? [parent] : []);
			if (Result.isFailure(r)) return Result.fail(r.failure);
			continue;
		}
		if (cmd[1] === "cherry-pick") {
			const a = attrs(line, rest, at, ["id", "tag", "parent"]);
			if (Result.isFailure(a)) return Result.fail(a.failure);
			const from = a.success.id;
			if (from === undefined) return fail(line, "cherry-pick needs id: of the commit to copy", at);
			const picked = commits.find((c) => c.id === from);
			if (!picked) return fail(line, `No commit with id "${from}"`, at);
			if (picked.branch === current)
				return fail(line, `Commit "${from}" is already on branch "${current}"`, at);
			const r = add(
				line,
				0,
				a.success.tag !== undefined ? { tag: a.success.tag } : {},
				"cherry-pick",
				parent ? [parent] : [],
				from,
			);
			if (Result.isFailure(r)) return Result.fail(r.failure);
			continue;
		}

		const name = NAME.exec(rest);
		if (!name) return fail(line, `Expected a branch name after ${cmd[1]}`, at);
		const branch = unquote(name[1]!);
		const after = rest.slice(name[0].length);
		const afterAt = at + name[0].length;

		if (cmd[1] === "branch") {
			const a = attrs(line, after, afterAt, ["order"]);
			if (Result.isFailure(a)) return Result.fail(a.failure);
			if (branches.has(branch)) return fail(line, `Branch "${branch}" already exists`, at);
			const order = a.success.order === undefined ? undefined : Number(a.success.order);
			if (order !== undefined && !Number.isFinite(order))
				return fail(line, "order must be a number", afterAt);
			branches.set(branch, { order, index: branches.size });
			heads.set(branch, parent);
			current = branch;
		} else if (cmd[1] === "checkout" || cmd[1] === "switch") {
			if (after.trim() !== "") return fail(line, `Unexpected "${after.trim()}"`, afterAt);
			if (!branches.has(branch)) return fail(line, `No branch named "${branch}"`, at);
			current = branch;
		} else {
			const a = attrs(line, after, afterAt, ["id", "type", "tag"]);
			if (Result.isFailure(a)) return Result.fail(a.failure);
			if (!branches.has(branch)) return fail(line, `No branch named "${branch}"`, at);
			if (branch === current) return fail(line, `Can't merge branch "${branch}" into itself`, at);
			const other = heads.get(branch);
			if (!other) return fail(line, `Branch "${branch}" has no commits to merge`, at);
			if (other === parent) return fail(line, `Branch "${branch}" has nothing new to merge`, at);
			const r = add(line, 0, a.success, "merge", parent ? [parent, other] : [other]);
			if (Result.isFailure(r)) return Result.fail(r.failure);
		}
	}

	const ordered = [...branches]
		.map(([name, b]) => ({ name, order: b.order ?? b.index, index: b.index }))
		.sort((a, b) => a.order - b.order || a.index - b.index);

	return Result.succeed(
		new GitGraph({
			...(source.title ? { title: source.title } : {}),
			direction: (head[1] as Direction | undefined) ?? "LR",
			commits,
			branches: ordered.map((b) => new Branch({ name: b.name, order: b.order })),
		}),
	);
};
