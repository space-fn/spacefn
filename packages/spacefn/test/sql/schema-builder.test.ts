import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

import {
	compileOps,
	compileScript,
	Migration,
	replay,
	SchemaCompileError,
	SnapshotError,
} from "../../src/sql/schema/index.ts";

const createShops = Migration.make((schema) =>
	schema.create("shops", (t) => {
		t.id();
		t.string("slug").unique();
		t.string("name");
		t.boolean("open").default(true);
		t.timestamps();
	}),
);

const createProducts = Migration.make((schema) =>
	schema.create("products", (t) => {
		t.id();
		t.foreignId("shop_id").constrained().cascadeOnDelete();
		t.string("name");
		t.integer("price");
		t.integer("stock").default(0);
		t.text("note").nullable();
	}),
);

describe("Migration.make", () => {
	it("records the steps without running anything", () => {
		expect(createShops.ops).toHaveLength(1);
		expect(createShops.ops[0]).toMatchObject({ kind: "create", table: "shops" });
		expect(createShops.transaction).toBeUndefined();
	});

	it("records that it runs outside a transaction", () => {
		const index = Migration.make(
			(schema) => schema.raw("CREATE INDEX CONCURRENTLY shops_name ON shops (name)"),
			{ transaction: false },
		);
		expect(index.transaction).toBe(false);
	});
});

describe("compileOps", () => {
	it("renders SQLite", () => {
		expect(compileOps(createShops.ops, "sqlite")).toEqual([
			[
				'CREATE TABLE "shops" (',
				'\t"id" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,',
				'\t"slug" TEXT NOT NULL,',
				'\t"name" TEXT NOT NULL,',
				'\t"open" INTEGER NOT NULL DEFAULT 1,',
				"\t\"created_at\" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),",
				"\t\"updated_at\" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
				")",
			].join("\n"),
			'CREATE UNIQUE INDEX "shops_slug_unique" ON "shops" ("slug")',
		]);
	});

	it("renders Postgres and MySQL types and foreign keys", () => {
		const pg = compileOps(createProducts.ops, "postgres")[0]!;
		expect(pg).toContain('"id" BIGSERIAL PRIMARY KEY NOT NULL');
		expect(pg).toContain('"shop_id" BIGINT NOT NULL');
		expect(pg).toContain('FOREIGN KEY ("shop_id") REFERENCES "shops" ("id") ON DELETE CASCADE');
		const my = compileOps(createShops.ops, "mysql")[0]!;
		expect(my).toContain("`id` BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY NOT NULL");
		expect(my).toContain("`slug` VARCHAR(255) NOT NULL");
		expect(my).toContain("`open` TINYINT(1) NOT NULL DEFAULT 1");
	});

	it("keeps steps for other dialects out", () => {
		const migration = Migration.make((schema) =>
			schema.raw("SELECT 1").on("postgres", (s) => s.raw("CREATE EXTENSION citext")),
		);
		expect(compileOps(migration.ops, "sqlite")).toEqual(["SELECT 1"]);
		expect(compileOps(migration.ops, "postgres")).toEqual(["SELECT 1", "CREATE EXTENSION citext"]);
	});

	it("refuses what SQLite can't alter", () => {
		const required = Migration.make((schema) =>
			schema.table("shops", (t) => {
				t.string("url");
			}),
		);
		expect(() => compileOps(required.ops, "sqlite")).toThrow(SchemaCompileError);
		expect(compileOps(required.ops, "postgres")).toEqual([
			'ALTER TABLE "shops" ADD COLUMN "url" VARCHAR(255) NOT NULL',
		]);
	});

	it("runs on SQLite", () => {
		const alter = Migration.make((schema) =>
			schema.table("products", (t) => {
				t.string("sku").nullable().unique();
				t.renameColumn("note", "description");
				t.dropColumn("stock");
			}),
		);
		const db = new DatabaseSync(":memory:");
		for (const m of [createShops, createProducts, alter]) db.exec(compileScript(m.ops, "sqlite"));
		db.exec("INSERT INTO shops (slug, name) VALUES ('a', 'A')");
		db.exec("INSERT INTO products (shop_id, name, price, sku) VALUES (1, 'x', 1, 's')");
		const row = db.prepare("SELECT * FROM shops").get() as Record<string, unknown>;
		expect(row.open).toBe(1);
		expect(String(row.created_at)).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
		expect(Object.keys(db.prepare("SELECT * FROM products").get() as object)).toEqual([
			"id",
			"shop_id",
			"name",
			"price",
			"description",
			"sku",
		]);
	});
});

describe("replay", () => {
	it("gives the schema the migrations leave", () => {
		const snapshot = replay(
			[
				{ id: "1_shops", ops: createShops.ops },
				{ id: "2_products", ops: createProducts.ops },
				{
					id: "3_rename",
					ops: Migration.make((s) => s.table("products", (t) => t.renameColumn("note", "body")))
						.ops,
				},
			],
			"sqlite",
		);
		expect(Object.keys(snapshot.tables)).toEqual(["products", "shops"]);
		const shops = snapshot.tables.shops!;
		expect(shops.primaryKey).toEqual(["id"]);
		expect(shops.columns[0]).toEqual({
			name: "id",
			type: "bigInteger",
			nullable: false,
			hasDefault: true,
			autoIncrement: true,
		});
		expect(shops.indexes).toEqual([{ name: "shops_slug_unique", columns: ["slug"], unique: true }]);
		const products = snapshot.tables.products!;
		expect(products.columns.map((c) => c.name)).toContain("body");
		expect(products.foreignKeys).toEqual([
			{ columns: ["shop_id"], table: "shops", references: ["id"], onDelete: "cascade" },
		]);
	});

	it("names the migration that doesn't fit", () => {
		expect(() =>
			replay(
				[{ id: "1_alter", ops: Migration.make((s) => s.table("nope", (t) => t.text("x"))).ops }],
				"sqlite",
			),
		).toThrow(new SnapshotError("1_alter: table nope doesn't exist"));
	});
});
