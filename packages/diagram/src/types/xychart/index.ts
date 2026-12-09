import { diagramType } from "../types.ts";
import { draw } from "./draw.ts";
import { parse } from "./parse.ts";

export const xychart = diagramType({ keywords: ["xychart-beta", "xychart"], parse, draw });
