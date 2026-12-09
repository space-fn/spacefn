import { flowchart } from "./flowchart/index.ts";
import { gantt } from "./gantt/index.ts";
import { journey } from "./journey/index.ts";
import { sequence } from "./sequence/index.ts";
import { timeline } from "./timeline/index.ts";
import type { DiagramType } from "./types.ts";

/** Every diagram type spacefn-diagram draws, one line each. */
// biome-ignore lint/suspicious/noExplicitAny: each type keeps its own tree type; the registry only routes.
export const types: ReadonlyArray<DiagramType<any>> = [
	flowchart,
	sequence,
	journey,
	gantt,
	timeline,
];
