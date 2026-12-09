import { diagramType } from "../types.ts";
import { draw } from "./draw.ts";
import { parse } from "./parse.ts";

export const flowchart = diagramType({ keywords: ["flowchart", "graph"], parse, draw });
