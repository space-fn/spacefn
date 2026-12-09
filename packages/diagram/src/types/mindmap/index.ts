import { diagramType } from "../types.ts";
import { draw } from "./draw.ts";
import { parse } from "./parse.ts";

export const mindmap = diagramType({ keywords: ["mindmap"], parse, draw });
