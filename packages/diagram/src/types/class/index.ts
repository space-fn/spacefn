import { diagramType } from "../types.ts";
import { draw } from "./draw.ts";
import { parse } from "./parse.ts";

export const classDiagram = diagramType({
	keywords: ["classDiagram", "classDiagram-v2"],
	parse,
	draw,
});
