import { describe, expect, it } from "vitest";

import { draw, errorOf, parseWith } from "../../../test/helpers.ts";
import { sequence } from "./index.ts";

const parse = (source: string) => parseWith(sequence, source);

describe("sequence", () => {
	it("reads participants in order, with aliases and actors", () => {
		const seq = parse(`sequenceDiagram
			actor U as User
			participant B as Browser
			U->>B: open
			B->>Server: GET /`);
		expect(seq.participants.map((p) => [p.id, p.label, p.kind])).toEqual([
			["U", "User", "actor"],
			["B", "Browser", "participant"],
			["Server", "Server", "participant"],
		]);
	});

	it("reads every arrow", () => {
		const seq = parse(`sequenceDiagram
			A->B: a
			A-->B: b
			A->>B: c
			A-->>B: d
			A-xB: e
			A--xB: f
			A-)B: g
			A--)B: h`);
		expect(
			seq.events.map((e) => (e._tag === "Message" ? `${e.stroke} ${e.head} ${e.text}` : e._tag)),
		).toEqual([
			"solid none a",
			"dotted none b",
			"solid arrow c",
			"dotted arrow d",
			"solid cross e",
			"dotted cross f",
			"solid open g",
			"dotted open h",
		]);
	});

	it("numbers messages, activates with + and -, and reads notes", () => {
		const seq = parse(`sequenceDiagram
			autonumber 10
			A->>+B: call
			Note over A,B: shared<br/>note
			note left of A: left
			B-->>-A: done
			activate A
			deactivate A`);
		expect(
			seq.events.map((e) =>
				e._tag === "Message"
					? `${e.number} ${e.from}${e.to}`
					: e._tag === "Note"
						? `${e.placement} ${e.actors.join(",")} ${e.text}`
						: e._tag === "Activation"
							? `${e.actor} ${e.active}`
							: e._tag,
			),
		).toEqual([
			"10 AB",
			"B true",
			"over A,B shared\nnote",
			"left A left",
			"11 BA",
			"B false",
			"A true",
			"A false",
		]);
	});

	it("reads nested blocks and their branches", () => {
		const seq = parse(`sequenceDiagram
			loop every minute
				alt ok
					A->>B: yes
				else not ok
					A->>B: no
				end
			end
			par one
				A->>B: x
			and two
				A->>C: y
			end
			rect rgb(0, 0, 255)
				A->>B: z
			end`);
		expect(
			seq.events
				.filter((e) => e._tag !== "Message")
				.map((e) =>
					e._tag === "BlockStart"
						? `${e.kind}:${e.text}`
						: e._tag === "BlockBranch"
							? `|${e.text}`
							: "end",
				),
		).toEqual([
			"loop:every minute",
			"alt:ok",
			"|not ok",
			"end",
			"end",
			"par:one",
			"|two",
			"end",
			"rect:",
			"end",
		]);
	});

	it("ignores accessibility and link lines, and reads a title", () => {
		const seq = parse(`sequenceDiagram
			title: Hello
			accTitle: x
			link A: Docs @ https://example.com
			A->>B: hi`);
		expect(seq.title).toBe("Hello");
		expect(seq.events).toHaveLength(1);
	});

	it("names the line and column of an error", () => {
		expect(errorOf(sequence, "sequenceDiagram\nA->>B: ok\n  A => B: no")).toEqual({
			line: 3,
			column: 3,
			message: 'Expected a message such as A->>B: text, found "A => B: no"',
		});
		expect(errorOf(sequence, "sequenceDiagram\nloop x\nA->>B: y").message).toBe(
			"`loop` has no `end`",
		);
		expect(errorOf(sequence, "sequenceDiagram\nend").message).toBe(
			"`end` without a matching block",
		);
		expect(errorOf(sequence, "sequenceDiagram\nopt x\nelse y\nend").message).toBe(
			"`else` belongs inside `alt`",
		);
		expect(errorOf(sequence, "sequenceDiagram\ndeactivate A").message).toBe("A is not active");
		expect(errorOf(sequence, "sequenceDiagram\nbox Aqua\nend").message).toBe(
			"`box` isn't supported",
		);
	});

	it("draws classes only, with no inline colours", () => {
		const svg = draw(`sequenceDiagram
			autonumber
			actor U
			U->>+S: go
			S->>S: think
			Note right of S: hmm
			alt ok
				S-->>-U: done
			else no
				S--xU: fail
			end`);
		expect(svg).toMatch(/^<svg [^>]*class="diagram diagram-sequence"/);
		expect(svg).toContain('class="diagram-seq-actor"');
		expect(svg).toContain('class="diagram-seq-activation"');
		expect(svg).toContain('class="diagram-seq-note-box"');
		expect(svg).toContain('class="diagram-seq-block diagram-seq-block-alt"');
		expect(svg).toContain('marker-end="url(#t-arrow)"');
		expect(svg).toContain(">think<");
		expect(svg).not.toMatch(/\b(fill|stroke|style)=/);
	});
});
