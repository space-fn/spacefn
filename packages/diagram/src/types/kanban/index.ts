import { diagramType } from "../types.ts";
import { draw } from "./draw.ts";
import { parse } from "./parse.ts";

export const kanban = diagramType({ keywords: ["kanban"], parse, draw });
