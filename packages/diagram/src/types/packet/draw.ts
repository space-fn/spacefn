import { Effect } from "effect";

import { frame } from "../../frame.ts";
import { FontSize, TextMeasure } from "../../measure.ts";
import { el, num, textBlock } from "../../svg.ts";
import type { DrawContext } from "../types.ts";
import type { Packet } from "./parse.ts";

const BITS = 32;
const BIT = 20;
const ROW = 40;
/** Room above each row for the bit numbers. */
const NUMBERS = 14;
const BIT_SIZE = 10;

export const draw = Effect.fn("packet.draw")(function* (packet: Packet, _ctx: DrawContext) {
	const measure = yield* TextMeasure;
	const rows = Math.floor(packet.blocks.at(-1)!.end / BITS) + 1;
	const pitch = NUMBERS + ROW;
	const parts: string[] = [];
	for (const block of packet.blocks) {
		// A block that crosses a row end is drawn once per row.
		for (let start = block.start; start <= block.end;) {
			const row = Math.floor(start / BITS);
			const end = Math.min(block.end, row * BITS + BITS - 1);
			const x = (start % BITS) * BIT;
			const width = (end - start + 1) * BIT;
			const y = row * pitch + NUMBERS;
			const centre = { x: x + width / 2, y: y + ROW / 2 };
			const w = measure.width(block.label, FontSize.small);
			// A label too wide for its block turns on its side when that fits the row.
			const turn = w > width - 6 && w <= ROW - 6;
			parts.push(
				el(
					"g",
					{ class: "diagram-packet-block" },
					el("rect", { class: "diagram-packet-box", x, y, width, height: ROW }),
					!turn
						? textBlock(block.label, centre, FontSize.small, "diagram-packet-label")
						: el(
								"g",
								{ transform: `rotate(-90 ${num(centre.x)} ${num(centre.y)})` },
								textBlock(block.label, centre, FontSize.small, "diagram-packet-label"),
							),
					textBlock(
						String(start),
						{ x: x + 2, y: y - NUMBERS / 2 },
						BIT_SIZE,
						"diagram-packet-bit",
						"start",
					),
					end > start
						? textBlock(
								String(end),
								{ x: x + width - 2, y: y - NUMBERS / 2 },
								BIT_SIZE,
								"diagram-packet-bit",
								"end",
							)
						: "",
				),
			);
			start = end + 1;
		}
	}
	return frame({
		type: "packet",
		title: packet.title,
		width: BITS * BIT,
		height: rows * pitch,
		body: parts.join(""),
	});
});
