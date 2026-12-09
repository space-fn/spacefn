import { describe, expect, it } from "vitest";

import { draw, errorOf, parseWith } from "../../../test/helpers.ts";
import { packet } from "./index.ts";

const parse = (source: string) => parseWith(packet, source);

describe("packet", () => {
	it("reads ranges, single bits and counted blocks in order", () => {
		const chart = parse(`packet-beta
			title TCP
			0-15: "Source port"
			16: "URG"
			+3: "Flags"`);
		expect(chart.title).toBe("TCP");
		expect(chart.blocks.map((b) => [b.start, b.end, b.label])).toEqual([
			[0, 15, "Source port"],
			[16, 16, "URG"],
			[17, 19, "Flags"],
		]);
	});

	it("names the line and column of an error", () => {
		expect(errorOf(packet, 'packet-beta\n0-7: "A"\n9-15: "B"')).toEqual({
			line: 3,
			column: 1,
			message: "Expected this block to start at bit 8",
		});
		expect(errorOf(packet, 'packet-beta\n0-7: "A"\n8-3: "B"')).toEqual({
			line: 3,
			column: 3,
			message: "Expected a block of one bit or more",
		});
		expect(errorOf(packet, "packet-beta\n0-7 Source").line).toBe(2);
		expect(errorOf(packet, "packet").message).toBe("A packet needs at least one block");
	});

	it("draws a block that crosses a row end once per row", () => {
		const svg = draw('packet-beta\n0-39: "Wide"');
		expect(svg.match(/class="diagram-packet-box"/g)).toHaveLength(2);
		expect(svg).toContain(">31<");
		expect(svg).toContain(">32<");
		expect(svg).not.toMatch(/\b(fill|stroke|style)=/);
	});
});
