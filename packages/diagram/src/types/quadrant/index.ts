import { diagramType } from "../types.ts";
import { draw } from "./draw.ts";
import { parse } from "./parse.ts";

export const quadrant = diagramType({ keywords: ["quadrantChart"], parse, draw });
