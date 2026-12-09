import { diagramType } from "../types.ts";
import { draw } from "./draw.ts";
import { parse } from "./parse.ts";

export const gitgraph = diagramType({ keywords: ["gitGraph"], parse, draw });
