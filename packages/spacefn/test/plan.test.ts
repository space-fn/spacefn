import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import type { AppConfig } from "../src/app-config.ts";
import { planApp, uiTag } from "../src/codegen/plan.ts";
import type { AppTree } from "../src/codegen/scan-app.ts";

const tree = (parts: Partial<AppTree> = {}): AppTree => ({
	env: false,
	entry: true,
	head: false,
	routes: [],
	queues: [],
	crons: [],
	cronSources: {},
	routeSources: {},
	codeFiles: [],
	durableObjects: [],
	workflows: [],
	assets: [],
	public: [],
	db: [],
	gitignore: "node_modules\n.space/\n",
	...parts,
});

const config = (parts: Partial<AppConfig> = {}): AppConfig => ({
	target: "cloudflare",
	name: "todo",
	folders: [],
	...parts,
});

/** A database folder with its config.json: an object, raw text, or `null` for none. */
const dbFolder = (
	name: string,
	config: object | string | null = { driver: "d1", migrateOn: "startup" },
) => ({
	name,
	migrations: [],
	queries: [],
	config:
		config === null ? undefined : typeof config === "string" ? config : JSON.stringify(config),
});

const plan = (t: AppTree, c = config(), mode: "dev" | "prod" = "dev") =>
	Effect.runSync(planApp(t, c, mode));
const planError = (t: AppTree, c = config(), mode: "dev" | "prod" = "dev") =>
	Effect.runSync(Effect.flip(planApp(t, c, mode)));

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
		expect(plan(t, config(), "dev").routes.map((r) => r.path)).toEqual(["/debug"]);
		expect(plan(t, config(), "prod").routes.map((r) => r.path)).toEqual(["/metrics"]);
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

	it("names queues, crons, Durable Objects and workflows from their files", () => {
		const result = plan(
			tree({
				queues: ["emails.ts", "notes.md"],
				crons: ["nightly.ts"],
				cronSources: { "nightly.ts": 'export default cron(\n\t"0  3 * * *",\n\tjob,\n);' },
				durableObjects: ["chat-room.ts"],
				workflows: ["order-flow.ts"],
			}),
		);
		expect(result.queues).toEqual([
			{ name: "emails", file: "app/queues/emails.ts", binding: "QUEUE_EMAILS" },
		]);
		expect(result.crons).toEqual([
			{ name: "nightly", file: "app/crons/nightly.ts", schedule: "0 3 * * *" },
		]);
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
			message: "public/health is served at /health, before app/routes/health.ts could answer",
			file: "public/health",
		});
		expect(planError(tree({ routes, public: ["about.html"] })).code).toBe("PUBLIC_SHADOWS_ROUTE");
		expect(planError(tree({ routes, public: ["index.html"] })).code).toBe("PUBLIC_SHADOWS_ROUTE");
	});
});

describe("planApp target and config checks", () => {
	it("allows Durable Objects and workflows only on Cloudflare", () => {
		const error = planError(tree({ durableObjects: ["room.ts"] }), config({ target: "bun" }));
		expect(error).toMatchObject({
			code: "TARGET_UNSUPPORTED",
			file: "app/durable-objects/room.ts",
		});
		expect(planError(tree({ workflows: ["flow.ts"] }), config({ target: "bun" })).code).toBe(
			"TARGET_UNSUPPORTED",
		);
	});

	it("reads each database's driver and migrateOn from its config.json", () => {
		const result = plan(
			tree({
				db: [
					dbFolder("main"),
					dbFolder("rooms", { $schema: "x.json", driver: "durable-object", migrateOn: "call" }),
				],
			}),
		);
		expect(result.db.map((d) => [d.name, d.driver, d.migrateOn, d.binding])).toEqual([
			["main", "d1", "startup", "DB_MAIN"],
			["rooms", "durable-object", "call", "DB_ROOMS"],
		]);
	});

	it("opens a database at startup unless its config.json says manual", () => {
		const result = plan(
			tree({
				db: [
					dbFolder("main"),
					dbFolder("tenant", { driver: "libsql", migrateOn: "startup", open: "manual" }),
				],
			}),
		);
		expect(result.db.map((d) => [d.name, d.open])).toEqual([
			["main", "startup"],
			["tenant", "manual"],
		]);
		expect(
			planError(
				tree({ db: [dbFolder("main", { driver: "d1", migrateOn: "startup", open: "later" })] }),
			).code,
		).toBe("DB_CONFIG_INVALID");
	});

	it("requires a valid config.json, and a driver the target has", () => {
		const error = (json: object | string | null, target: "cloudflare" | "bun" = "cloudflare") =>
			planError(tree({ db: [dbFolder("main", json)] }), config({ target }));
		expect(error(null)).toMatchObject({
			code: "DB_CONFIG_MISSING",
			file: "app/db/main/config.json",
			hint: 'Create it: { "driver": "d1", "migrateOn": "startup" }',
		});
		expect(error("{ nope")).toMatchObject({ code: "DB_CONFIG_INVALID" });
		expect(error({ driver: "postgres", migrateOn: "startup" }).code).toBe("DB_CONFIG_INVALID");
		expect(error({ driver: "d1" }).code).toBe("DB_CONFIG_INVALID");
		expect(error({ driver: "d1", "migrate-on": "startup", migrateOn: "startup" }).code).toBe(
			"DB_CONFIG_INVALID",
		);
		expect(error({ driver: "d1", migrateOn: "startup" }, "bun")).toMatchObject({
			code: "TARGET_UNSUPPORTED",
			file: "app/db/main/config.json",
		});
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
		const error = planError(tree({ db: [{ ...dbFolder("main"), queries: [query] }] }));
		expect(error).toMatchObject({ code: "DB_PARAM_TYPE", file: "app/db/main/queries" });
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
			const error = planError(tree({ db: [{ ...dbFolder("main"), queries: [query] }] }));
			expect(error).toMatchObject({ code: "DB_QUERY_RESERVED", file: "app/db/main/queries" });
		}
	});

	it("requires .space/ in .gitignore", () => {
		for (const gitignore of [".space", "/.space/", "dist\n.space/\n"])
			expect(plan(tree({ gitignore })).target, gitignore).toBe("cloudflare");
		for (const gitignore of [undefined, "dist\n", ".spaceship\n", "# .space\n"])
			expect(planError(tree({ gitignore })).code, String(gitignore)).toBe("GITIGNORE_SPACE");
	});

	it.effect("needs each cron schedule as a valid string literal", () =>
		Effect.gen(function* () {
			const code = (source: string) =>
				Effect.flip(
					planApp(tree({ crons: ["x.ts"], cronSources: { "x.ts": source } }), config(), "dev"),
				).pipe(Effect.map((error) => error.code));
			expect(yield* code("export default cron(SCHEDULE, job);")).toBe("CRON_SCHEDULE_LITERAL");
			expect(yield* code("export default cron(`${m} * * * *`, job);")).toBe(
				"CRON_SCHEDULE_LITERAL",
			);
			expect(yield* code('export default cron("daily", job);')).toBe("CRON_SCHEDULE");
		}),
	);
});
