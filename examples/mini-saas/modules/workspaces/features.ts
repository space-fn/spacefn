import { Feature } from "spacefn";

import { Workspace } from "./models.ts";

/**
 * The board view of issues: on for pro workspaces when first checked. A
 * Feature stays as first decided, so a plan change forgets it (see changePlan).
 */
export const Board = Feature.make("board", {
	for: Workspace,
	resolve: (workspace) => workspace.plan === "pro",
});
