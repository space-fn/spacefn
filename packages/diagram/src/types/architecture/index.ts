import { diagramType } from "../types.ts";
import { draw } from "./draw.ts";
import { parse } from "./parse.ts";

export const architecture = diagramType({ keywords: ["architecture-beta"], parse, draw });
