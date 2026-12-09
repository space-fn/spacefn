import { FontSize, LINE_HEIGHT, type TextMeasure } from "./measure.ts";
import { type Box, el, textBlock } from "./svg.ts";

/** One row of a record: cells aligned in columns across its section. */
export interface Row {
	readonly cells: ReadonlyArray<string>;
	/** Extra class on the row's text, such as a static or abstract member. */
	readonly className?: string;
}

/** A box with a header band and sections of rows: a class, an entity, a requirement. */
export interface RecordSpec {
	/** A small line above the title, such as «interface». */
	readonly kicker?: string | undefined;
	readonly title: string;
	readonly sections: ReadonlyArray<ReadonlyArray<Row>>;
}

export interface RecordLayout {
	readonly width: number;
	readonly height: number;
	readonly headerHeight: number;
	/** Each section's column widths and height. */
	readonly sections: ReadonlyArray<{
		readonly columns: ReadonlyArray<number>;
		readonly height: number;
	}>;
}

const PAD_X = 12;
const HEAD_PAD = 8;
const SECTION_PAD = 6;
const CELL_GAP = 14;
const ROW = FontSize.small * LINE_HEIGHT + 4;
const MIN_WIDTH = 96;

/** Measures a record so the layout can place it. */
export const measureRecord = (measure: TextMeasure["Service"], spec: RecordSpec): RecordLayout => {
	const kicker = spec.kicker ? FontSize.small * LINE_HEIGHT : 0;
	const titleLines = spec.title.split("\n");
	const headerHeight = kicker + titleLines.length * FontSize.label * LINE_HEIGHT + 2 * HEAD_PAD;
	const headerWidth = Math.max(
		spec.kicker ? measure.width(spec.kicker, FontSize.small) : 0,
		...titleLines.map((line) => measure.width(line, FontSize.label, true)),
	);
	const sections = spec.sections.map((rows) => {
		const count = Math.max(0, ...rows.map((r) => r.cells.length));
		const columns = Array.from({ length: count }, (_, i) =>
			Math.max(0, ...rows.map((r) => measure.width(r.cells[i] ?? "", FontSize.small))),
		);
		return { columns, height: rows.length * ROW + 2 * SECTION_PAD };
	});
	const sectionWidth = (columns: ReadonlyArray<number>) =>
		columns.reduce((a, b) => a + b, 0) + CELL_GAP * Math.max(0, columns.length - 1);
	const width = Math.max(
		MIN_WIDTH,
		headerWidth + 2 * PAD_X,
		...sections.map((s) => sectionWidth(s.columns) + 2 * PAD_X),
	);
	return {
		width,
		height: headerHeight + sections.reduce((a, s) => a + s.height, 0),
		headerHeight,
		sections,
	};
};

/**
 * Draws a record in its box. The header band is clipped to the box's rounded corners,
 * so its corners follow the Kit's radius set in CSS; the outline is drawn last, over it.
 */
export const drawRecord = (
	spec: RecordSpec,
	layout: RecordLayout,
	box: Box,
	clipId: string,
	className: string,
) => {
	const { x, y, width } = box;
	const parts: string[] = [
		el(
			"clipPath",
			{ id: clipId },
			el("rect", { class: "diagram-record-box", x, y, width, height: box.height }),
		),
		el("rect", { class: "diagram-record-box", x, y, width, height: box.height }),
		el("rect", {
			class: "diagram-record-header",
			x,
			y,
			width,
			height: layout.headerHeight,
			"clip-path": `url(#${clipId})`,
		}),
		// The outline goes over the header band so its border stays whole.
		el("path", {
			class: "diagram-record-divider",
			d: `M${x} ${y + layout.headerHeight}H${x + width}`,
		}),
		el("rect", { class: "diagram-record-outline", x, y, width, height: box.height }),
	];
	let top = y + HEAD_PAD;
	if (spec.kicker) {
		parts.push(
			textBlock(
				spec.kicker,
				{ x: x + width / 2, y: top + (FontSize.small * LINE_HEIGHT) / 2 },
				FontSize.small,
				"diagram-record-kicker",
			),
		);
		top += FontSize.small * LINE_HEIGHT;
	}
	const titleHeight = spec.title.split("\n").length * FontSize.label * LINE_HEIGHT;
	parts.push(
		textBlock(
			spec.title,
			{ x: x + width / 2, y: top + titleHeight / 2 },
			FontSize.label,
			"diagram-record-title",
		),
	);
	top = y + layout.headerHeight;
	spec.sections.forEach((rows, i) => {
		const section = layout.sections[i]!;
		if (i > 0)
			parts.push(el("path", { class: "diagram-record-divider", d: `M${x} ${top}H${x + width}` }));
		rows.forEach((row, r) => {
			const cy = top + SECTION_PAD + r * ROW + ROW / 2;
			let cx = x + PAD_X;
			row.cells.forEach((cell, c) => {
				if (cell) {
					parts.push(
						textBlock(
							cell,
							{ x: cx, y: cy },
							FontSize.small,
							`diagram-record-cell${row.className ? ` ${row.className}` : ""}`,
							"start",
						),
					);
				}
				cx += (section.columns[c] ?? 0) + CELL_GAP;
			});
		});
		top += section.height;
	});
	return el("g", { class: `diagram-record ${className}` }, ...parts);
};
