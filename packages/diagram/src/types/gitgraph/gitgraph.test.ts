import { describe, expect, it } from "vitest";

import { draw, errorOf, parseWith } from "../../../test/helpers.ts";
import { gitgraph } from "./index.ts";

const parse = (source: string) => parseWith(gitgraph, source);

describe("gitgraph", () => {
	it("reads the direction, defaulting to LR", () => {
		expect(parse("gitGraph\ncommit").direction).toBe("LR");
		expect(parse("gitGraph TB:\ncommit").direction).toBe("TB");
		expect(parse("gitGraph BT\ncommit").direction).toBe("BT");
	});

	it("reads commits, branches, checkouts and merges with their parents", () => {
		const graph = parse(`gitGraph
			commit id: "a"
			branch dev
			commit id: "b" type: HIGHLIGHT tag: "beta"
			checkout main
			commit id: "c" type: REVERSE
			merge dev id: "m"`);
		expect(graph.commits.map((c) => [c.id, c.branch, c.parents, c.kind, c.type, c.tag])).toEqual([
			["a", "main", [], "commit", "normal", undefined],
			["b", "dev", ["a"], "commit", "highlight", "beta"],
			["c", "main", ["a"], "commit", "reverse", undefined],
			["m", "main", ["c", "b"], "merge", "normal", undefined],
		]);
	});

	it("generates ids it doesn't show", () => {
		const [c] = parse("gitGraph\ncommit").commits;
		expect(c?.id).toBe("0");
		expect(c?.label).toBe("");
	});

	it("orders lanes by order: then by declaration", () => {
		const graph = parse(`gitGraph
			commit
			branch b order: 5
			branch a order: 1
			switch main
			branch c`);
		expect(graph.branches.map((b) => b.name)).toEqual(["main", "a", "c", "b"]);
	});

	it("cherry-picks a commit from another branch", () => {
		const graph = parse(`gitGraph
			commit id: "a"
			branch fix
			commit id: "f"
			checkout main
			cherry-pick id: "f"`);
		expect(graph.commits.at(-1)).toMatchObject({
			kind: "cherry-pick",
			source: "f",
			parents: ["a"],
			branch: "main",
		});
	});

	it("ignores comments and front matter titles", () => {
		const graph = parse("---\ntitle: Flow\n---\ngitGraph\n%% hi\ncommit %% trailing\naccTitle: x");
		expect(graph.title).toBe("Flow");
		expect(graph.commits).toHaveLength(1);
	});

	it("names the line and column of an error", () => {
		expect(errorOf(gitgraph, "gitGraph\ncommit\ncheckout nope")).toEqual({
			line: 3,
			column: 10,
			message: 'No branch named "nope"',
		});
		expect(errorOf(gitgraph, "gitGraph\ncommit colour: red")).toEqual({
			line: 2,
			column: 8,
			message: 'Unknown attribute "colour"; expected id, type, tag, msg',
		});
		expect(errorOf(gitgraph, "gitGraph\ncommit\nmerge main").message).toBe(
			`Can't merge branch "main" into itself`,
		);
		expect(errorOf(gitgraph, "gitGraph\ncommit\nbranch main").line).toBe(3);
		expect(errorOf(gitgraph, "gitGraph\nrebase").line).toBe(2);
		expect(errorOf(gitgraph, 'gitGraph\ncommit id: "a"\ncommit id: "a"').line).toBe(3);
	});

	it("draws classes only, with no inline colours", () => {
		const svg = draw(`gitGraph
			commit id: "a"
			branch dev
			commit id: "b" tag: "v1"
			checkout main
			merge dev`);
		expect(svg).toMatch(/^<svg [^>]*class="diagram diagram-gitgraph"/);
		expect(svg).toContain("diagram-git-merge");
		expect(svg).toContain('class="diagram-git-link diagram-git-hue-2"');
		expect(svg).toContain(">v1<");
		expect(svg).not.toMatch(/\b(fill|stroke|style)=/);
	});
});
