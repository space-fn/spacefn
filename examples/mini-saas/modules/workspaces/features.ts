import { Feature } from "spacefn";

import { Workspace } from "./models.ts";

/**
 * The board view of issues: on for pro workspaces. It follows the plan, so it
 * isn't remembered; `space feature:activate board --for <id>` still turns it on for one.
 */
export const Board = Feature.make("board", {
	for: Workspace,
	resolve: (workspace) => workspace.plan === "pro",
	remember: false,
});
