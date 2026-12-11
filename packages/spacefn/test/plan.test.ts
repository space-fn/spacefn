import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import type { AppConfig } from "../src/app-config.ts";
import { planApp, uiTag } from "../src/codegen/plan.ts";
import type { AppTree } from "../src/codegen/scan-app.ts";
import { appConfig, dbFolder, stackConfig, tree, usedDb } from "./codegen-fixtures.ts";

describe("planApp Stack name", () => {
	it("refuses a name that can't be a resource name", () => {
		const app = appConfig();
		for (const name of ["My App", "@acme/web", "shop_1", "1st", ""]) {
			const error = Effect.runSync(
				Effect.flip(planApp(tree({}), app, stackConfig([app], { name }), "dev")),
			);
			expect([error.code, error.file], name).toEqual(["NAME_INVALID", "infra/app.ts"]);
		}
	});
});

const plan = (t: AppTree, app: AppConfig = appConfig(), mode: "dev" | "prod" = "dev") =>
	Effect.runSync(planApp(t, app, stackConfig([app]), mode));
const planError = (t: AppTree, app: AppConfig = appConfig(), mode: "dev" | "prod" = "dev") =>
	Effect.runSync(Effect.flip(planApp(t, app, stackConfig([app]), mode)));

describe("planApp Effect UI pages", () => {
	const page = 'import { Html } from "effect/ui/html";\nexport default Html.component({});';

	it("splits files that import effect/ui off the server routes", () => {
		const result = plan(
			tree({
				routes: ["index.ts", "users/[id].ts", "health.ts"],
				routeSources: {
					"index.ts": page,
					"users/[id].ts": page,
					"health.ts": "export default route();",
				},
			}),
		);
		expect(result.routes.map((r) => r.path)).toEqual(["/health"]);
		expect(result.ui.map((r) => [r.path, r.tag])).toEqual([
			["/", "Index"],
			["/users/:id", "UsersId"],
		]);
	});

	it("takes a file that imports Page as a page, and one that imports only Locale as a route", () => {
		const result = plan(
			tree({
				routes: ["index.ts", "lang/[locale].ts"],
				routeSources: {
					"index.ts": 'import { Page } from "spacefn/ui";\nexport default Page.make({});',
					"lang/[locale].ts": 'import { Locale } from "spacefn/ui";\nexport default route();',
				},
			}),
		);
		expect(result.routes.map((r) => r.path)).toEqual(["/lang/:locale"]);
		expect(result.ui.map((r) => r.path)).toEqual(["/"]);
	});

	it("names pages after their paths", () => {
		expect(uiTag("app/routes/(shop)/cart/index.tsx")).toBe("Cart");
		expect(uiTag("app/routes/blog/[...slug].ts")).toBe("BlogSlug");
		expect(uiTag("app/routes/404.ts")).toBe("Page404");
		expect(uiTag("app/routes/about-us.dev.ts")).toBe("AboutUs");
	});

	it("rejects two pages with the same name", () => {
		const error = planError(
			tree({
				routes: ["user-id.ts", "userId.ts"],
				routeSources: { "user-id.ts": page, "userId.ts": page },
			}),
		);
		expect(error.code).toBe("UI_TAG_DUP");
	});
});

describe("planApp server queries and commands", () => {
	it("pairs each *.server.ts file with the shared file beside it", () => {
		const result = plan(
			tree({
				codeFiles: [
					"modules/todos/api.server.ts",
					"modules/todos/api.ts",
					"modules/todos/todos.ts",
				],
			}),
		);
		expect(result.api).toEqual([
			{ shared: "modules/todos/api.ts", server: "modules/todos/api.server.ts" },
		]);
	});

	it("rejects a *.server.ts file without its shared file", () => {
		const error = planError(tree({ codeFiles: ["modules/todos/api.server.ts"] }));
		expect([error.code, error.file]).toEqual(["API_SHARED_MISSING", "modules/todos/api.server.ts"]);
	});

	it("serves only the modules an App lists", () => {
		const files = [
			"modules/todos/api.server.ts",
			"modules/todos/api.ts",
			"modules/users/api.server.ts",
			"modules/users/api.ts",
			"lib/health.server.ts",
			"lib/health.ts",
		];
		const result = plan(tree({ codeFiles: files }), { ...appConfig(), modules: ["todos"] });
		expect(result.api.map((api) => api.server)).toEqual([
			"modules/todos/api.server.ts",
			"lib/health.server.ts",
		]);
		const error = planError(tree({ codeFiles: files }), { ...appConfig(), modules: ["billing"] });
		expect(error.code).toBe("APP_MODULE_MISSING");
	});
});

describe("planApp routes", () => {
	it("orders routes most specific first, with app-relative files", () => {
		const result = plan(
			tree({ routes: ["api/users/[id].ts", "api/users/me.ts", "_util.ts", "index.ts"] }),
		);
		expect(result.routes.map((r) => [r.path, r.file])).toEqual([
			["/", "app/routes/index.ts"],
			["/api/users/me", "app/routes/api/users/me.ts"],
			["/api/users/:id", "app/routes/api/users/[id].ts"],
		]);
	});

	it("keeps only the current mode's files", () => {
		const t = tree({ routes: ["debug.dev.ts", "metrics.prod.ts"] });
		expect(plan(t, appConfig(), "dev").routes.map((r) => r.path)).toEqual(["/debug"]);
		expect(plan(t, appConfig(), "prod").routes.map((r) => r.path)).toEqual(["/metrics"]);
	});

	it("rejects two files that serve the same requests, even with different param names", () => {
		for (const routes of [
			["users.ts", "users/index.ts"],
			["users/[id].ts", "users/[userId].ts"],
		]) {
			const error = planError(tree({ routes }));
			expect(error.code).toBe("ROUTE_DUP");
		}
	});

	it("points a bad segment at the file under app/", () => {
		expect(planError(tree({ routes: ["[user-id].ts"] })).file).toBe("app/routes/[user-id].ts");
	});
});

describe("planApp units", () => {
	it("finds _middleware.ts in app/routes/, outer folders first, skipping private folders", () => {
		const result = plan(
			tree({
				routes: [
					"admin/users/_middleware.ts",
					"_middleware.ts",
					"admin/_middleware.ts",
					"(shop)/_middleware.ts",
					"_shared/_middleware.ts",
					"admin/_middleware.test.ts",
					"admin/index.ts",
				],
			}),
		);
		expect(result.middleware).toEqual([
			{ folder: "app/routes", file: "app/routes/_middleware.ts" },
			{ folder: "app/routes/(shop)", file: "app/routes/(shop)/_middleware.ts" },
			{ folder: "app/routes/admin", file: "app/routes/admin/_middleware.ts" },
			{ folder: "app/routes/admin/users", file: "app/routes/admin/users/_middleware.ts" },
		]);
		expect(result.routes.map((r) => r.file)).toEqual(["app/routes/admin/index.ts"]);
	});

	it("finds _404, _500 and _503 in app/routes/ only, and keeps them out of the routes", () => {
		const result = plan(
			tree({ routes: ["_503.ts", "_404.tsx", "admin/_404.ts", "_500.ts", "_418.ts", "index.ts"] }),
		);
		expect(result.errorPages).toEqual([
			{ status: 404, file: "app/routes/_404.tsx" },
			{ status: 500, file: "app/routes/_500.ts" },
			{ status: 503, file: "app/routes/_503.ts" },
		]);
		expect(result.routes.map((r) => r.file)).toEqual(["app/routes/index.ts"]);
	});

	it("names Durable Objects and workflows from their files", () => {
		const result = plan(tree({ durableObjects: ["chat-room.ts"], workflows: ["order-flow.ts"] }));
		expect(result.durableObjects).toEqual([
			{
				name: "chat-room",
				file: "app/durable-objects/chat-room.ts",
				binding: "DO_CHAT_ROOM",
				className: "ChatRoom",
			},
		]);
		expect(result.workflows[0]).toMatchObject({ className: "OrderFlow", binding: "WF_ORDER_FLOW" });
	});

	it("accepts scripts and stylesheets as assets entries but not two with one name", () => {
		expect(plan(tree({ assets: ["main.ts", "style.css", "types.d.ts"] })).assets).toEqual([
			"app/assets/main.ts",
			"app/assets/style.css",
		]);
		expect(planError(tree({ assets: ["main.css", "main.ts"] })).code).toBe("ASSETS_DUP_ENTRY");
	});

	it("refuses a public/ file at a route's URL, HTML ones at Cloudflare's URLs too", () => {
		const routes = ["index.ts", "health.ts", "about.ts", "users/[id].ts"];
		expect(plan(tree({ routes, public: ["favicon.ico", "users/1"] })).routes).toHaveLength(4);
		expect(planError(tree({ routes, public: ["health"] }))).toMatchObject({
			code: "PUBLIC_SHADOWS_ROUTE",
			message: "app/public/health is served at /health, before app/routes/health.ts could answer",
			file: "app/public/health",
		});
		expect(planError(tree({ routes, public: ["about.html"] })).code).toBe("PUBLIC_SHADOWS_ROUTE");
		expect(planError(tree({ routes, public: ["index.html"] })).code).toBe("PUBLIC_SHADOWS_ROUTE");
	});

	it("points a public/ at the app root to the App's own folder", () => {
		expect(planError(tree({ rootPublic: true }))).toMatchObject({
			code: "PUBLIC_AT_ROOT",
			hint: expect.stringContaining("mv public app/public"),
		});
	});
});

describe("planApp Platform and database checks", () => {
	it("allows Durable Objects and workflows only on Cloudflare", () => {
		const node = appConfig({ platform: "bun" });
		expect(planError(tree({ durableObjects: ["room.ts"] }), node)).toMatchObject({
			code: "PLATFORM_UNSUPPORTED",
			file: "app/durable-objects/room.ts",
		});
		expect(planError(tree({ workflows: ["flow.ts"] }), node).code).toBe("PLATFORM_UNSUPPORTED");
	});

	it("plans the databases the App uses, with their folder of app/db/", () => {
		const app = appConfig({
			uses: [
				usedDb("main"),
				usedDb("rooms", { driver: "durable-object", migrateOn: "call" }),
				usedDb("tenant", { driver: "libsql", open: "manual" }),
			],
		});
		const result = plan(tree({ db: [dbFolder("main"), dbFolder("rooms")] }), app);
		expect(result.db.map((d) => [d.name, d.driver, d.migrateOn, d.open, d.binding])).toEqual([
			["main", "d1", "startup", "startup", "DB_MAIN"],
			["rooms", "durable-object", "call", "startup", "DB_ROOMS"],
			["tenant", "libsql", "startup", "manual", "DB_TENANT"],
		]);
		expect(plan(tree(), appConfig({ platform: "bun", uses: [usedDb("main")] })).db[0]?.driver).toBe(
			"libsql",
		);
	});

	it("plans a Postgres database on its own driver, with a Postgres snapshot", () => {
		const shop = usedDb("shop", { dialect: "postgres" });
		const main = usedDb("main", { dialect: "postgres", driver: "postgres" });
		for (const platform of ["cloudflare", "bun"] as const) {
			const result = plan(tree(), appConfig({ platform, uses: [shop, main] }));
			expect(result.db.map((d) => [d.driver, d.snapshot.dialect])).toEqual([
				["postgres", "postgres"],
				["postgres", "postgres"],
			]);
		}
	});

	it("leaves out the databases the App doesn't use", () => {
		const other = appConfig({ name: "admin", uses: [usedDb("main")] });
		const web = appConfig();
		const result = Effect.runSync(
			planApp(tree({ db: [dbFolder("main")] }), web, stackConfig([web, other]), "dev"),
		);
		expect(result.db).toEqual([]);
	});

	it("rejects an undeclared database/ folder, and a driver the Platform lacks", () => {
		expect(planError(tree({ db: [dbFolder("main")] }))).toMatchObject({
			code: "DB_UNDECLARED",
			file: "database/main",
		});
		expect(
			planError(tree(), appConfig({ platform: "bun", uses: [usedDb("main", { driver: "d1" })] })),
		).toMatchObject({ code: "PLATFORM_UNSUPPORTED", file: "config/db.ts" });
	});

	it("rejects a @param type the generated types cannot express", () => {
		const query = {
			name: "find",
			mode: "one" as const,
			sql: "",
			boundSql: "",
			columns: [],
			paramNames: ["id"],
			paramTypes: { id: "int" },
			parts: [],
		};
		const error = planError(
			tree({ db: [dbFolder("main", { queries: [query] })] }),
			appConfig({ uses: [usedDb("main")] }),
		);
		expect(error).toMatchObject({ code: "DB_PARAM_TYPE", file: "database/main/queries" });
	});

	it("rejects a query or folder named like a static of the database class", () => {
		for (const name of ["layer", "migrate.all"]) {
			const query = {
				name,
				mode: "exec" as const,
				sql: "",
				boundSql: "",
				columns: [],
				paramNames: [],
				paramTypes: {},
				parts: [],
			};
			const error = planError(
				tree({ db: [dbFolder("main", { queries: [query] })] }),
				appConfig({ uses: [usedDb("main")] }),
			);
			expect(error).toMatchObject({ code: "DB_QUERY_RESERVED", file: "database/main/queries" });
		}
	});

	it("requires .space/ in .gitignore", () => {
		for (const gitignore of [".space", "/.space/", "dist\n.space/\n"])
			expect(plan(tree({ gitignore })).platform, gitignore).toBe("cloudflare");
		for (const gitignore of [undefined, "dist\n", ".spaceship\n", "# .space\n"])
			expect(planError(tree({ gitignore })).code, String(gitignore)).toBe("GITIGNORE_SPACE");
	});
});
