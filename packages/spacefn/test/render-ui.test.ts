import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { planApp } from "../src/codegen/plan.ts";
import { renderManifest } from "../src/codegen/render-manifest.ts";
import { renderUi } from "../src/codegen/render-ui.ts";
import { appConfig, stackConfig, tree } from "./codegen-fixtures.ts";

const page = 'import { Html } from "effect/ui/html";';

const plan = (routes: Record<string, string>, codeFiles: readonly string[] = [], head = false) =>
	Effect.runSync(
		planApp(
			tree({
				head,
				routes: Object.keys(routes),
				routeSources: routes,
				codeFiles,
				gitignore: ".space/\n",
			}),
			appConfig({ name: "shop", platform: "node" }),
			stackConfig([appConfig({ name: "shop", platform: "node" })]),
			"dev",
		),
	);

describe("renderUi", () => {
	it("gives the browser the shared api.ts files, never the *.server.ts ones", () => {
		const files = renderUi(
			plan({ "index.ts": page }, ["modules/todos/api.server.ts", "modules/todos/api.ts"]),
		);
		expect(files["ui/api.ts"]).toContain('import * as Shared0 from "../../modules/todos/api.ts";');
		expect(files["ui/api.ts"]).toContain("export const api = [Shared0];");
		expect(files["ui/client.ts"]).toContain("apiClient(api)");
		expect(files["ui/client.ts"]).toContain("defineGestures();");
		for (const file of ["ui/api.ts", "ui/client.ts", "ui/app.ts"])
			expect(files[file]).not.toContain(".server.ts");
	});

	it("gives the server each page by its route's name", () => {
		const files = renderUi(plan({ "index.ts": page, "users/[id].ts": page }));
		expect(files["ui/api.ts"]).toContain("export const api = [];");
		expect(files["ui/server.ts"]).toContain('import Page0 from "../../app/routes/index.ts";');
		expect(files["ui/server.ts"]).toContain(
			"export const pages = { Index: Page0, UsersId: Page1 };",
		);
	});

	it("starts every page's head from app/head.ts when it exists", () => {
		const app = renderUi(plan({ "index.ts": page }, [], true))["ui/app.ts"];
		expect(app).toContain('import head from "../../app/head.ts";');
		expect(app).toContain("head: () => head,");
		expect(renderUi(plan({ "index.ts": page }))["ui/app.ts"]).not.toContain("head");
	});

	it("writes nothing for an app without Effect UI pages", () => {
		expect(renderUi(plan({ "health.ts": "export default route();" }))).toEqual({});
	});

	it("builds the routes union from the pages' paths, params as strings", () => {
		const files = renderUi(
			plan({ "index.ts": page, "users/[id].ts": page, "docs/[...path].ts": page }),
		);
		expect(Object.keys(files).sort()).toEqual([
			"ui/api.ts",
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

	it("declares the search params a page's Page.search names, as optional strings", () => {
		const searching = `${page}
export default Page.search({
	search: Schema.String, // what's typed: "a, b"
	'hours': Schema.NumberFromString,
	status: Schema.Literals(["open", "closed"]).pipe(Schema.check({ a: 1 })),
	/* deprecated */ sort,
}).make({});`;
		const routes = renderUi(plan({ "users/[id].ts": searching, "index.ts": searching }))[
			"ui/routes.ts"
		];
		expect(routes).toContain(
			'\tIndex: Route.make("/", { search: { search: Schema.optional(Schema.String), hours: Schema.optional(Schema.String), status: Schema.optional(Schema.String), sort: Schema.optional(Schema.String) } }),',
		);
		expect(routes).toContain(
			'\tUsersId: Route.make("/users/:id", { params: { id: Schema.String }, search: { search: Schema.optional(Schema.String), hours: Schema.optional(Schema.String), status: Schema.optional(Schema.String), sort: Schema.optional(Schema.String) } }),',
		);
	});

	it("ignores a .search call that names no params", () => {
		const other = `${page}\nconst at = text.search(/x/);`;
		expect(renderUi(plan({ "index.ts": other }))["ui/routes.ts"]).toContain(
			'\tIndex: Route.make("/"),',
		);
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

	it("pairs each api.ts with the api.server.ts beside it, on the server only", () => {
		const manifest = renderManifest(
			plan({ "index.ts": page }, ["modules/todos/api.server.ts", "modules/todos/api.ts"]),
		);
		expect(manifest).toContain('import * as apiShared0 from "../modules/todos/api.ts";');
		expect(manifest).toContain('import * as apiServer0 from "../modules/todos/api.server.ts";');
		expect(manifest).toContain(
			'\t\t{ file: "modules/todos/api.server.ts", shared: apiShared0, server: apiServer0 },',
		);
	});
});
