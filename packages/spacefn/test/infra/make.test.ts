import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { gen } from "spacefn/internal/codegen";

import { loadInfra } from "../../src/infra/load-infra.ts";
import channel from "../../src/infra/make/channel.ts";
import command from "../../src/infra/make/command.ts";
import consoleCommand from "../../src/infra/make/console.ts";
import endpoint from "../../src/infra/make/endpoint.ts";
import event from "../../src/infra/make/event.ts";
import { addImports, kebab, pascal, tableName } from "../../src/infra/make/generator.ts";
import job from "../../src/infra/make/job.ts";
import mail from "../../src/infra/make/mail.ts";
import migration, {
	migrationSource,
	pivotSource,
	timestamp,
} from "../../src/infra/make/migration.ts";
import model from "../../src/infra/make/model.ts";
import module from "../../src/infra/make/module.ts";
import notification from "../../src/infra/make/notification.ts";
import page from "../../src/infra/make/page.ts";
import policy from "../../src/infra/make/policy.ts";
import query from "../../src/infra/make/query.ts";
import { fixtureApp } from "./fixture.ts";

const none = Option.none<string>();

describe("names", () => {
	it("splits any casing into words", () => {
		expect(pascal("order-item")).toBe("OrderItem");
		expect(kebab("OrderItem")).toBe("order-item");
		expect(tableName("OrderItem")).toBe("order_items");
		expect(tableName("Category")).toBe("categories");
		expect(tableName("Box")).toBe("boxes");
	});

	it("stamps a migration in UTC", () => {
		expect(timestamp(new Date(Date.UTC(2026, 0, 2, 3, 4, 5)))).toBe("2026_01_02_030405");
		expect(migrationSource("add_sku_to_products")).toContain('schema.table("products"');
	});

	it("writes a Pivot with a unique index on its two keys", () => {
		const source = pivotSource("product_tags", ["product", "tag"]);
		expect(source).toContain('schema.create("product_tags"');
		expect(source).toContain('t.foreignId("product_id").constrained();');
		expect(source).toContain('t.foreignId("tag_id").constrained();');
		expect(source).toContain('t.unique(["product_id", "tag_id"]);');
		expect(source).not.toContain("t.id()");
	});
});

describe("addImports", () => {
	it("merges names into an import of the same module", () => {
		expect(
			addImports('import { Effect } from "effect";\n\nconst x = 1;\n', [
				{ from: "effect", names: ["Effect", "Schema"] },
				{ from: "spacefn", names: ["Job"] },
			]),
		).toBe(
			'import { Effect, Schema } from "effect";\nimport { Job } from "spacefn";\n\nconst x = 1;\n',
		);
	});

	it("adds a default import, and imports to a file without any", () => {
		expect(addImports("const x = 1;\n", [{ from: "#space/db/main.ts", default: "MainDb" }])).toBe(
			'import MainDb from "#space/db/main.ts";\n\nconst x = 1;\n',
		);
	});
});

describe("space make:*", () => {
	it.live(
		"writes files that typecheck",
		() =>
			Effect.gen(function* () {
				const app = yield* Effect.acquireRelease(
					Effect.promise(() => fixtureApp("mini-shopify")),
					(fixture) => Effect.promise(fixture.cleanup),
				);
				const { root } = app;
				const shops = Option.some("shops");
				const written = [
					...(yield* module.run(root, { name: "orders" })),
					...(yield* model.run(root, {
						name: "Order",
						module: none,
						db: Option.some("shop"),
						migration: true,
						factory: true,
						softDeletes: true,
					})),
					...(yield* policy.run(root, { name: "Order", module: none })),
					...(yield* migration.run(root, {
						name: "add_note_to_orders",
						db: Option.some("shop"),
						pivot: none,
					})),
					...(yield* job.run(root, { name: "SendReceipt", module: shops, queue: none })),
					...(yield* event.run(root, { name: "ShopClosed", module: shops })),
					...(yield* mail.run(root, {
						name: "ShopClosedMail",
						module: shops,
						queued: true,
						queue: none,
					})),
					...(yield* notification.run(root, {
						name: "ShopClosedNotice",
						recipient: "User",
						module: shops,
						queued: false,
						queue: Option.some("Emails"),
						table: true,
						db: Option.some("platform"),
					})),
					...(yield* page.run(root, { path: "orders/[id]", app: none })),
					...(yield* consoleCommand.run(root, { name: "orders:prune" })),
				];
				expect(written.map(({ file, action }) => `${action} ${file}`)).toEqual([
					"created modules/orders/api.ts",
					"created modules/orders/api.server.ts",
					"created modules/orders/orders.ts",
					"created modules/orders/models.ts",
					expect.stringMatching(
						/^created database\/shop\/migrations\/\d{4}_\d\d_\d\d_\d{6}_create_orders\.ts$/,
					),
					"created modules/orders/policies.ts",
					expect.stringMatching(
						/^created database\/shop\/migrations\/\d{4}_\d\d_\d\d_\d{6}_add_note_to_orders\.ts$/,
					),
					"updated modules/shops/jobs.ts",
					"updated modules/shops/events.ts",
					"updated modules/shops/mail.ts",
					"created modules/shops/notifications.ts",
					expect.stringMatching(
						/^created database\/platform\/migrations\/\d{4}_\d\d_\d\d_\d{6}_create_notifications\.ts$/,
					),
					"created app/routes/orders/[id].ts",
					"created console/orders/prune.ts",
				]);

				const again = yield* Effect.flip(event.run(root, { name: "ShopClosed", module: shops }));
				expect(again.message).toBe("modules/shops/events.ts already declares ShopClosed");
				const pivot = yield* Effect.flip(
					migration.run(root, {
						name: "order_tags",
						db: Option.some("shop"),
						pivot: Option.some("order,tag"),
					}),
				);
				expect(pivot.hint).toContain("create_product_tags --pivot product,tag");
				const queues = yield* Effect.flip(
					job.run(root, { name: "X", module: shops, queue: Option.some("Nope") }),
				);
				expect(queues.hint).toContain("Emails");
				const nobody = yield* Effect.flip(
					notification.run(root, {
						name: "X",
						recipient: "Nobody",
						module: shops,
						queued: false,
						queue: none,
						table: false,
						db: none,
					}),
				);
				expect(nobody.message).toBe("No module declares the Model Nobody");
				const which = yield* Effect.flip(event.run(root, { name: "X", module: none }));
				expect(which.hint).toContain("catalog, orders, shops");

				const models = yield* Effect.promise(() =>
					readFile(join(root, "modules/orders/models.ts"), "utf8"),
				);
				expect(models).toContain('{ table: "orders", db: ShopDb, softDeletes: true }');
				expect(models).toContain("deletedAt: Model.DeletedAt");
				expect(models).toContain("OrderFactory = Model.factory(Order");
				const policies = yield* Effect.promise(() =>
					readFile(join(root, "modules/orders/policies.ts"), "utf8"),
				);
				expect(policies).toContain('import { Order } from "./models.ts";');
				expect(policies).toContain("OrderPolicy = Policy.make(Order, {");
				const mails = yield* Effect.promise(() =>
					readFile(join(root, "modules/shops/mail.ts"), "utf8"),
				);
				expect(mails).toContain("Mail.queue(new ShopClosedMail({}), { to })");
				expect(mails).toContain("\t\tqueue: Emails,");
				const notices = yield* Effect.promise(() =>
					readFile(join(root, "modules/shops/notifications.ts"), "utf8"),
				);
				expect(notices).toContain("\t\trecipient: User,\n\t\tqueue: Emails,");

				yield* gen(root, "dev", yield* loadInfra(root));
				const tsrs = spawnSync(
					join(root, "node_modules", ".bin", "tsrs"),
					["--noEmit", "-p", root],
					{
						encoding: "utf8",
					},
				);
				expect(tsrs.stdout + tsrs.stderr).toBe("");
			}).pipe(Effect.scoped),
		120_000,
	);

	it.live(
		"adds Queries, Commands, Endpoints and Channels to a fresh starter",
		() =>
			Effect.gen(function* () {
				const app = yield* Effect.acquireRelease(
					Effect.promise(() => fixtureApp("starter-bun")),
					(fixture) => Effect.promise(fixture.cleanup),
				);
				const { root } = app;
				const written = [
					...(yield* query.run(root, { name: "FindTodo", module: none })),
					...(yield* command.run(root, { name: "ArchiveTodo", module: none })),
					...(yield* endpoint.run(root, { path: "webhooks/[id]", method: "post", app: none })),
					...(yield* endpoint.run(root, { path: "status", method: "get", app: none })),
					...(yield* channel.run(root, { name: "TodoUpdates", module: none })),
				];
				expect(written.map(({ file, action }) => `${action} ${file}`)).toEqual([
					"updated modules/todos/api.ts",
					"updated modules/todos/api.server.ts",
					"updated modules/todos/api.ts",
					"updated modules/todos/api.server.ts",
					"created app/routes/webhooks/[id].ts",
					"created app/routes/status.ts",
					"updated modules/todos/api.ts",
				]);

				const handled = yield* Effect.flip(query.run(root, { name: "ListTodos", module: none }));
				expect(handled.message).toBe("modules/todos/api.ts already declares ListTodos");
				const server = yield* Effect.promise(() =>
					readFile(join(root, "modules/todos/api.server.ts"), "utf8"),
				);
				expect(server).toContain("\tFindTodo: ({ id }) => Effect.succeed(");
				expect(server).toContain("\tArchiveTodo: ({ id }) => Effect.log(");
				const webhook = yield* Effect.promise(() =>
					readFile(join(root, "app/routes/webhooks/[id].ts"), "utf8"),
				);
				expect(webhook).toContain("// POST /webhooks/:id:");
				expect(webhook).toContain('Endpoint.post({ params, access: "authenticated" })');

				yield* gen(root, "dev", yield* loadInfra(root));
				const tsrs = spawnSync(
					join(root, "node_modules", ".bin", "tsrs"),
					["--noEmit", "-p", root],
					{
						encoding: "utf8",
					},
				);
				expect(tsrs.stdout + tsrs.stderr).toBe("");
			}).pipe(Effect.scoped),
		120_000,
	);
});
