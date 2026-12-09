import { diagramType } from "../types.ts";
import { draw } from "./draw.ts";
import { parse } from "./parse.ts";

export const requirementDiagram = diagramType({ keywords: ["requirementDiagram"], parse, draw });
