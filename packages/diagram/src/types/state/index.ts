import { diagramType } from "../types.ts";
import { draw } from "./draw.ts";
import { parse } from "./parse.ts";

export const stateDiagram = diagramType({
	keywords: ["stateDiagram", "stateDiagram-v2"],
	parse,
	draw,
});
