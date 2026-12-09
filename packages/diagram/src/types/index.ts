import { flowchart } from "./flowchart/index.ts";
import { packet } from "./packet/index.ts";
import { pie } from "./pie/index.ts";
import { quadrant } from "./quadrant/index.ts";
import { radar } from "./radar/index.ts";
import { sankey } from "./sankey/index.ts";
import { treemap } from "./treemap/index.ts";
import type { DiagramType } from "./types.ts";
import { xychart } from "./xychart/index.ts";

/** Every diagram type spacefn-diagram draws, one line each. */
// biome-ignore lint/suspicious/noExplicitAny: each type keeps its own tree type; the registry only routes.
export const types: ReadonlyArray<DiagramType<any>> = [
	flowchart,
	packet,
	pie,
	quadrant,
	radar,
	sankey,
	treemap,
	xychart,
];
