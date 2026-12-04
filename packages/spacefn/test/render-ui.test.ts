import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { planApp } from "../src/codegen/plan.ts";
import { renderManifest } from "../src/codegen/render-manifest.ts";
import { renderUi } from "../src/codegen/render-ui.ts";
import type { AppTree } from "../src/codegen/scan-app.ts";

const page = 'import { Html } from "effect/ui/html";';

const plan = (routes: Record<string, string>) =>
	Effect.runSync(
		planApp(
			{
				env: false,
				entry: true,
				routes: Object.keys(routes),
				queues: [],
				crons: [],
				cronSources: {},
				routeSources: routes,
				durableObjects: [],
				workflows: [],
				assets: [],
				public: [],
				db: [],
				gitignore: ".space/\n",
			} satisfies AppTree,
			{ target: "bun", name: "shop", folders: [] },
			"dev",
		),
	);

describe("renderUi", () => {
	it("writes nothing for an app without Effect UI pages", () => {
		expect(renderUi(plan({ "health.ts": "export default route();" }))).toEqual({});
	});

	it("builds the routes union from the pages' paths, params as strings", () => {
		const files = renderUi(
			plan({ "index.ts": page, "users/[id].ts": page, "docs/[...path].ts": page }),
		);
		expect(Object.keys(files).sort()).toEqual([
			"ui/app.ts",
			"ui/client.ts",
			"ui/routes.ts",
			"ui/server.ts",
		]);
		expect(files["ui/routes.ts"]).toContain('\tIndex: Route.make("/"),');
		expect(files["ui/routes.ts"]).toContain(
			'\tUsersId: Route.make("/users/:id", { params: { id: Schema.String } }),',
		);
		expect(files["ui/routes.ts"]).toContain('\tDocsPath: Route.make("/docs/*"),');
	});

	it("shows each page in the app, imported from app/routes/", () => {
		const app = renderUi(plan({ "users/[id].ts": page }))["ui/app.ts"];
		expect(app).toContain('import Page0 from "../../app/routes/users/[id].ts";');
		expect(app).toContain(
			"\t\t\tUsersId: (route) => pageView(h, Page0, route, AppRoute.printPath(route)),",
		);
	});
});

describe("renderManifest with Effect UI pages", () => {
	it("lists the pages apart from the routes, with the generated app", () => {
		const manifest = renderManifest(plan({ "users/[id].ts": page, "health.ts": "" }));
		expect(manifest).toContain('import * as ui from "./ui/server.ts";');
		expect(manifest).toContain(
			'\t\t\t{ path: "/users/:id", params: ["id"], file: "app/routes/users/[id].ts", tag: "UsersId" },',
		);
		expect(manifest).toContain("\t\tmodule: ui,");
	});
});
