import { diagramType } from "../types.ts";
import { draw } from "./draw.ts";
import { parse } from "./parse.ts";

export const radar = diagramType({ keywords: ["radar-beta", "radar"], parse, draw });
