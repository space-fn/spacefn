import { diagramType } from "../types.ts";
import { draw } from "./draw.ts";
import { parse } from "./parse.ts";

export const c4 = diagramType({
	keywords: ["C4Context", "C4Container", "C4Component", "C4Dynamic", "C4Deployment"],
	parse,
	draw,
});
