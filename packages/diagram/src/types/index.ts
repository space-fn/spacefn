import { architecture } from "./architecture/index.ts";
import { block } from "./block/index.ts";
import { c4 } from "./c4/index.ts";
import { classDiagram } from "./class/index.ts";
import { erDiagram } from "./er/index.ts";
import { flowchart } from "./flowchart/index.ts";
import { gantt } from "./gantt/index.ts";
import { gitgraph } from "./gitgraph/index.ts";
import { journey } from "./journey/index.ts";
import { kanban } from "./kanban/index.ts";
import { mindmap } from "./mindmap/index.ts";
import { packet } from "./packet/index.ts";
import { pie } from "./pie/index.ts";
import { quadrant } from "./quadrant/index.ts";
import { radar } from "./radar/index.ts";
import { requirementDiagram } from "./requirement/index.ts";
import { sankey } from "./sankey/index.ts";
import { sequence } from "./sequence/index.ts";
import { stateDiagram } from "./state/index.ts";
import { timeline } from "./timeline/index.ts";
import { treemap } from "./treemap/index.ts";
import type { DiagramType } from "./types.ts";
import { xychart } from "./xychart/index.ts";

/** Every diagram type spacefn-diagram draws, one line each. */
// biome-ignore lint/suspicious/noExplicitAny: each type keeps its own tree type; the registry only routes.
export const types: ReadonlyArray<DiagramType<any>> = [
	flowchart,
	classDiagram,
	stateDiagram,
	erDiagram,
	requirementDiagram,
	sequence,
	journey,
	gantt,
	timeline,
	gitgraph,
	mindmap,
	kanban,
	block,
	c4,
	architecture,
	packet,
	pie,
	quadrant,
	radar,
	sankey,
	treemap,
	xychart,
];
