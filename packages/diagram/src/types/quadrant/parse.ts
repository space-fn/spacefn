import { Result, Schema } from "effect";

import { ParseError } from "../../errors.ts";
import { fail, label, type Line, type Source } from "../../source.ts";
import { IGNORED, toNumber } from "../chart.ts";

export class QuadrantPoint extends Schema.Class<QuadrantPoint>("QuadrantPoint")({
	label: Schema.String,
	/** 0 to 1, left to right. */
	x: Schema.Number,
	/** 0 to 1, bottom to top. */
	y: Schema.Number,
}) {}

/** An axis's two ends; `high` is empty when only one label was given. */
export class QuadrantAxis extends Schema.Class<QuadrantAxis>("QuadrantAxis")({
	low: Schema.String,
	high: Schema.String,
}) {}

export class Quadrant extends Schema.TaggedClass<Quadrant>()("Quadrant", {
	title: Schema.optionalKey(Schema.String),
	x: QuadrantAxis,
	y: QuadrantAxis,
	/** Quadrant labels 1 to 4: top right, top left, bottom left, bottom right. */
	quadrants: Schema.Array(Schema.String),
	points: Schema.Array(QuadrantPoint),
}) {}

const AXIS = /^([xy])-axis\s+(.*?)(?:\s*-->\s*(.*))?$/;
// `Name: [x, y]`, then styling (`radius: 10`, `:::class`) that is ignored.
const POINT = /^(.+?)(?::::[\w-]+)?\s*:\s*\[([^\]]*)\]/;

const coordinate = (line: Line, text: string, offset: number) => {
	const n = toNumber(text);
	return n === undefined || n < 0 || n > 1
		? fail(line, `Expected a number from 0 to 1, found "${text}"`, offset)
		: Result.succeed(n);
};

/** Parses Mermaid's `quadrantChart`: title, axes, quadrant labels and `Name: [x, y]` points. */
export const parse = (source: Source): Result.Result<Quadrant, ParseError> => {
	const [header, ...body] = source.lines;
	if (!header)
		return Result.fail(new ParseError({ message: "The diagram is empty", line: 1, column: 1 }));
	if (header.text !== "quadrantChart") return fail(header, "Expected `quadrantChart`");
	let title = source.title;
	const axes = {
		x: new QuadrantAxis({ low: "", high: "" }),
		y: new QuadrantAxis({ low: "", high: "" }),
	};
	const quadrants = ["", "", "", ""];
	const points: QuadrantPoint[] = [];
	for (const line of body) {
		const text = line.text;
		if (IGNORED.test(text) || /^classDef\b/.test(text)) continue;
		const t = /^title\s+(.*)$/.exec(text);
		if (t) {
			title = label(t[1]!);
			continue;
		}
		const axis = AXIS.exec(text);
		if (axis) {
			axes[axis[1] as "x" | "y"] = new QuadrantAxis({
				low: label(axis[2]!),
				high: axis[3] ? label(axis[3]) : "",
			});
			continue;
		}
		const q = /^quadrant-([1-4])\s+(.*)$/.exec(text);
		if (q) {
			quadrants[Number(q[1]) - 1] = label(q[2]!);
			continue;
		}
		const p = POINT.exec(text);
		if (!p)
			return fail(
				line,
				"Expected a title, an axis, a quadrant label or a point such as A: [0.3, 0.6]",
			);
		const coords = p[2]!.split(",");
		if (coords.length !== 2)
			return fail(line, "A point needs two coordinates, [x, y]", text.indexOf("["));
		const start = text.indexOf("[") + 1;
		const lead = (s: string) => s.length - s.trimStart().length;
		const x = coordinate(line, coords[0]!.trim(), start + lead(coords[0]!));
		if (Result.isFailure(x)) return Result.fail(x.failure);
		const y = coordinate(line, coords[1]!.trim(), start + coords[0]!.length + 1 + lead(coords[1]!));
		if (Result.isFailure(y)) return Result.fail(y.failure);
		points.push(new QuadrantPoint({ label: label(p[1]!), x: x.success, y: y.success }));
	}
	return Result.succeed(new Quadrant({ ...(title ? { title } : {}), ...axes, quadrants, points }));
};
