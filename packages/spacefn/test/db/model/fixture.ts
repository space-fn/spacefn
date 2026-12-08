// A shop's catalog, shaped like a generated `.space/db/catalog.ts`, on SQLite and on Postgres.
import { Layer, Schema } from "effect";

import { database } from "../../../src/db/database.ts";
import * as Model from "../../../src/db/model/index.ts";
import type { Query } from "../../../src/db/model/query.ts";
import { compileScript, Migration } from "../../../src/sql/schema/index.ts";
import { memoryDatabase, memoryPostgres } from "../../../src/testing/platform.ts";

const schema = Migration.make((schema) => {
	schema.create("products", (t) => {
		t.id();
		t.string("sku").unique();
		t.string("name");
		t.integer("price");
		t.dateTime("published_at").nullable();
		t.timestamps();
	});
	schema.create("tags", (t) => {
		t.id();
		t.string("name").unique();
		t.dateTime("deleted_at").nullable();
	});
	schema.create("reviews", (t) => {
		t.id();
		t.foreignId("product_id").constrained();
		t.string("body");
		t.dateTime("deleted_at").nullable();
		t.timestamps();
	});
	schema.create("product_tags", (t) => {
		t.foreignId("product_id").constrained();
		t.foreignId("tag_id").constrained();
		t.unique(["product_id", "tag_id"]);
	});
});

const migrations = (dialect: "sqlite" | "postgres") =>
	[{ id: "2026_01_01_000000_create_catalog", sql: compileScript(schema.ops, dialect) }] as const;

interface Tables {
	products: {
		id: "bigInteger";
		sku: "string";
		name: "string";
		price: "integer";
		published_at: "dateTime?";
		created_at: "dateTime?";
		updated_at: "dateTime?";
	};
	tags: { id: "bigInteger"; name: "string"; deleted_at: "dateTime?" };
	reviews: {
		id: "bigInteger";
		product_id: "bigInteger";
		body: "string";
		deleted_at: "dateTime?";
		created_at: "dateTime?";
		updated_at: "dateTime?";
	};
	product_tags: { product_id: "bigInteger"; tag_id: "bigInteger" };
}

export class CatalogDb extends database<CatalogDb, {}>()({
	name: "catalog",
	migrations: migrations("sqlite"),
	queries: {},
}) {
	declare readonly "~spacefn/tables": Tables;
}

export class Product extends Model.Class<Product>("Product")(
	{
		id: Model.Id,
		sku: Schema.String,
		name: Schema.String,
		price: Schema.Number,
		publishedAt: Schema.NullOr(Schema.DateTimeUtcFromString),
		createdAt: Model.CreatedAt,
		updatedAt: Model.UpdatedAt,
	},
	{ table: "products", db: CatalogDb },
) {
	static readonly tags = Model.belongsToMany(() => Tag, { pivot: "product_tags" });
	static readonly reviews = Model.hasMany(() => Review);
	static readonly published: Model.Scope<typeof Product> = (q) =>
		q.where(Product.publishedAt.isNotNull());
	static readonly cheaperThan =
		(price: number): Model.Scope<typeof Product> =>
		(q) =>
			q.where(Product.price.lt(price));
}

export class Tag extends Model.Class<Tag>("Tag")(
	{ id: Model.Id, name: Schema.String, deletedAt: Model.DeletedAt },
	{ table: "tags", db: CatalogDb, softDeletes: true },
) {
	static readonly products = Model.belongsToMany(() => Product, { pivot: "product_tags" });
}

export class Review extends Model.Class<Review>("Review")(
	{
		id: Model.Id,
		productId: Schema.Number,
		body: Schema.String,
		deletedAt: Model.DeletedAt,
		createdAt: Model.CreatedAt,
		updatedAt: Model.UpdatedAt,
	},
	{ table: "reviews", db: CatalogDb, softDeletes: true },
) {
	static readonly product = Model.belongsTo(() => Product);
}

export const ProductFactory = Model.factory(Product, {
	definition: (n) => ({ sku: `sku-${n}`, name: `Product ${n}`, price: n * 100, publishedAt: null }),
});

/** A fresh catalog per test, on each dialect. */
export const dialects = [
	{ name: "SQLite", connect: () => memoryDatabase(migrations("sqlite")) },
	{ name: "PGlite", connect: () => memoryPostgres(migrations("postgres")) },
].map(({ name, connect }) => ({
	name,
	layer: () => CatalogDb.layer(connect(), { migrate: false }).pipe(Layer.fresh),
}));

export type { Query };
