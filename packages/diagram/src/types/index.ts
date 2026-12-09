import { architecture } from "./architecture/index.ts";
import { block } from "./block/index.ts";
import { c4 } from "./c4/index.ts";
import { flowchart } from "./flowchart/index.ts";
import { gitgraph } from "./gitgraph/index.ts";
import { kanban } from "./kanban/index.ts";
import { mindmap } from "./mindmap/index.ts";
import type { DiagramType } from "./types.ts";

/** Every diagram type spacefn-diagram draws, one line each. */
// biome-ignore lint/suspicious/noExplicitAny: each type keeps its own tree type; the registry only routes.
export const types: ReadonlyArray<DiagramType<any>> = [
	flowchart,
	gitgraph,
	mindmap,
	kanban,
	block,
	c4,
	architecture,
];
