import { Effect } from "effect";

import type { StackConfig } from "../app-config.ts";
import type { SpaceError } from "../http/errors.ts";
import { planDocs, renderDocs } from "./docs.ts";
import { planApp, type AppPlan } from "./plan.ts";
import { renderApp } from "./render.ts";
import type { Mode } from "./route-path.ts";
import { scanApp } from "./scan-app.ts";
import { writeGenerated, type WriteResult } from "./write.ts";

/** Reads each App's folder and checks it against the Stack: everything codegen and the CLI work from. */
export const loadPlan = Effect.fnUntraced(function* (
	root: string,
	mode: Mode,
	stack: StackConfig,
): Effect.fn.Return<readonly AppPlan[], SpaceError> {
	return yield* Effect.forEach(stack.apps, (app) =>
		// Observe's folder is in spacefn, so its *.server.ts files are found there.
		scanApp(root, app.dir, app.observe ? [app.dir] : stack.folders).pipe(
			Effect.flatMap((tree) => planApp(tree, app, stack, mode)),
			Effect.flatMap((plan) =>
				Effect.map(planDocs(root, plan), (docs) => (docs.length > 0 ? { ...plan, docs } : plan)),
			),
		),
	);
});

/** {@link gen}, also giving the plans it wrote from. */
export const genPlan = Effect.fnUntraced(function* (
	root: string,
	mode: Mode,
	stack: StackConfig,
): Effect.fn.Return<
	{ readonly plans: readonly AppPlan[]; readonly result: WriteResult },
	SpaceError
> {
	const plans = yield* loadPlan(root, mode, stack);
	const docs = yield* renderDocs(root, plans);
	return { plans, result: yield* writeGenerated(root, { ...renderApp(plans), ...docs }) };
});

/** `space gen`: read each App's folder, check it, and write `.space/`. */
export const gen = (root: string, mode: Mode, stack: StackConfig) =>
	Effect.map(genPlan(root, mode, stack), ({ result }) => result);
