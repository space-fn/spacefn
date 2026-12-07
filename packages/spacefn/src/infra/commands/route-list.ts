// `space route:list`: each App's Pages and Endpoints, from the codegen plan, without importing app/.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { Console, Effect, Option } from "effect";
import { Command } from "effect/cli";
import { loadPlan, type AppPlan } from "spacefn/internal/codegen";

import { loadInfra } from "../load-infra.ts";
import { appFlag, exitWith, report } from "./kit.ts";

export interface ListedRoute {
	readonly method: string;
	readonly path: string;
	readonly kind: "Page" | "Endpoint" | "route";
	readonly file: string;
}

const ENDPOINT = /\bEndpoint\.(get|post|put|patch|delete|options)\s*\(/;

/** A route file's method, read from its `Endpoint.get(` call: `ANY` when it has none. */
export const routeMethod = (source: string): Pick<ListedRoute, "method" | "kind"> => {
	const match = ENDPOINT.exec(source);
	return match
		? { method: match[1]!.toUpperCase(), kind: "Endpoint" }
		: { method: "ANY", kind: "route" };
};

/** An App's routes in the order the router tries them: Endpoints first, then Pages. */
export const listRoutes = (root: string, plan: AppPlan) =>
	Effect.forEach(plan.routes, (route) =>
		Effect.promise(() => readFile(join(root, route.file), "utf8")).pipe(
			Effect.map((source): ListedRoute => ({
				...routeMethod(source),
				path: route.path,
				file: route.file,
			})),
		),
	).pipe(
		Effect.map((routes) => [
			...routes,
			...plan.ui.map((page): ListedRoute => ({
				method: "GET",
				path: page.path,
				kind: "Page",
				file: page.file,
			})),
		]),
	);

export const formatRoutes = (routes: readonly ListedRoute[]) => {
	if (routes.length === 0) return "  (no routes)";
	const width = (pick: (route: ListedRoute) => string) =>
		Math.max(...routes.map((r) => pick(r).length));
	const method = width((r) => r.method);
	const path = width((r) => r.path);
	const kind = width((r) => r.kind);
	return routes
		.map(
			(r) =>
				`  ${r.method.padEnd(method)}  ${r.path.padEnd(path)}  ${r.kind.padEnd(kind)}  ${r.file}`,
		)
		.join("\n");
};

export const routeListCommand = Command.make("route:list", { app: appFlag }, ({ app }) =>
	Effect.gen(function* () {
		const root = process.cwd();
		const plans = yield* loadPlan(root, "dev", yield* loadInfra(root));
		const name = Option.getOrUndefined(app);
		const selected = name === undefined ? plans : plans.filter((plan) => plan.name === name);
		if (selected.length === 0) return yield* exitWith(`space route:list: no App is named ${name}`);
		const blocks = yield* Effect.forEach(selected, (plan) =>
			listRoutes(root, plan).pipe(Effect.map((routes) => `${plan.name}:\n${formatRoutes(routes)}`)),
		);
		yield* Console.log(blocks.join("\n\n"));
	}).pipe(Effect.catch(report)),
).pipe(Command.withDescription("List each App's Pages and Endpoints: method, path, kind and file"));
