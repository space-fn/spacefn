import { diagramType } from "../types.ts";
import { draw } from "./draw.ts";
import { parse } from "./parse.ts";

export const packet = diagramType({ keywords: ["packet-beta", "packet"], parse, draw });
