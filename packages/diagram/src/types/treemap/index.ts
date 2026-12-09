import { diagramType } from "../types.ts";
import { draw } from "./draw.ts";
import { parse } from "./parse.ts";

export const treemap = diagramType({ keywords: ["treemap-beta", "treemap"], parse, draw });
