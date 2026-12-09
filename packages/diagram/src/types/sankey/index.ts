import { diagramType } from "../types.ts";
import { draw } from "./draw.ts";
import { parse } from "./parse.ts";

export const sankey = diagramType({ keywords: ["sankey-beta", "sankey"], parse, draw });
