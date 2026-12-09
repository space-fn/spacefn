import { diagramType } from "../types.ts";
import { draw } from "./draw.ts";
import { parse } from "./parse.ts";

export const gantt = diagramType({ keywords: ["gantt"], parse, draw });
