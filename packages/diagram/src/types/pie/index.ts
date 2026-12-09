import { diagramType } from "../types.ts";
import { draw } from "./draw.ts";
import { parse } from "./parse.ts";

export const pie = diagramType({ keywords: ["pie"], parse, draw });
