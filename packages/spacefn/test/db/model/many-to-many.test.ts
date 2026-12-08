import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { Statement } from "effect/sql";

import * as Model from "../../../src/db/model/index.ts";
import { CatalogDb, dialects, Product, ProductFactory, Tag } from "./fixture.ts";

const names = (rows: readonly { readonly name: string }[]) => rows.map((r) => r.name);

describe.each(dialects)("belongsToMany on $name", ({ name, layer }) => {
	it.live(
		"attaches, detaches and syncs links, and loads them with one join query",
		() =>
			Effect.gen(function* () {
				const [mug, cap] = yield* ProductFactory.createMany(2);
				const [red, blue, green] = yield* Effect.forEach(["red", "blue", "green"], (name) =>
					Tag.create({ name }),
				);
				yield* Product.tags.attach(mug!, [red!.id, blue!.id]);
				// A link that exists already stays as it is.
				yield* Product.tags.attach(mug!, [red!.id]);
				yield* Product.tags.attach(cap!, [blue!.id]);

				const statements: string[] = [];
				const counting = Effect.provideService(Statement.CurrentTransformer, (statement) =>
					Effect.sync(() => (statements.push(statement.compile()[0]), statement)),
				);
				const products = yield* counting(
					Product.query().with(Product.tags).orderBy(Product.id.asc()).get(),
				);
				expect(products.map((p) => names(p.tags))).toEqual([["red", "blue"], ["blue"]]);
				expect(statements).toHaveLength(2);
				expect(statements[1]).toContain("JOIN");

				const tags = yield* Tag.query().with(Tag.products).orderBy(Tag.id.asc()).get();
				expect(tags.map((t) => t.products.length)).toEqual([1, 2, 0]);

				yield* Product.tags.sync(mug!, [blue!.id, green!.id]);
				const synced = yield* Product.query()
					.where(Product.id.eq(mug!.id))
					.with(Product.tags)
					.firstOrFail();
				expect(names(synced.tags)).toEqual(["blue", "green"]);

				yield* Product.tags.detach(mug!, [blue!.id]);
				yield* Product.tags.detach(cap!);
				const left = yield* Product.query().with(Product.tags).orderBy(Product.id.asc()).get();
				expect(left.map((p) => names(p.tags))).toEqual([["green"], []]);

				yield* Product.tags.sync(mug!, []);
				expect(
					(yield* Tag.query().with(Tag.products).get()).every((t) => t.products.length === 0),
				).toBe(true);
			}).pipe(Effect.provide(layer())),
		30_000,
	);

	it.live(
		"takes more keys than D1's 100 parameters a query",
		() =>
			Effect.gen(function* () {
				const mug = yield* ProductFactory.create();
				const tags = yield* Effect.forEach(
					Array.from({ length: 120 }, (_, i) => i),
					(i) => Tag.create({ name: `t${i}` }),
				);
				const bound: number[] = [];
				const counting = Effect.provideService(Statement.CurrentTransformer, (statement) =>
					Effect.sync(() => (bound.push(statement.compile()[1].length), statement)),
				);
				yield* counting(
					Product.tags.sync(
						mug,
						tags.map((t) => t.id),
					),
				);
				const loaded = yield* counting(Product.query().with(Product.tags).firstOrFail());
				expect(loaded.tags).toHaveLength(120);
				yield* counting(
					Product.tags.sync(
						mug,
						tags.slice(0, 50).map((t) => t.id),
					),
				);
				const tagged = yield* counting(Tag.query().with(Tag.products).get());
				expect(tagged.filter((t) => t.products.length).length).toBe(50);
				// Postgres takes 65,535 parameters, and keeps the plain list.
				if (name === "SQLite") expect(Math.max(...bound)).toBeLessThanOrEqual(100);
			}).pipe(Effect.provide(layer())),
		30_000,
	);
});

describe("belongsToMany types", () => {
	it("is a type error when the Pivot or its keys aren't in the migrations", () => {
		const check = () => {
			// @ts-expect-error no migration creates table product_labels
			Model.belongsToMany(() => Tag, { pivot: "product_labels" });
			// @ts-expect-error label_id has no column in product_tags
			Model.belongsToMany(() => Tag, { pivot: "product_tags", relatedKey: "labelId" });
			Model.belongsToMany(() => Tag, { pivot: "product_tags", foreignKey: "productId" });
		};
		expect(check).toBeTypeOf("function");
	});

	it("types relation keys against each Model's fields", () => {
		const check = () => {
			// @ts-expect-error a Tag has no field shopId
			Model.hasMany(() => Tag, { foreignKey: "shopId" });
			// @ts-expect-error a Product has no field code
			Model.belongsTo(() => Product, { ownerKey: "code" });
			class Label extends Model.Class<Label>("Label")(
				{ id: Model.Id, name: Schema.String },
				{ table: "tags", db: CatalogDb },
			) {
				static readonly product = Model.belongsTo(() => Product, { foreignKey: "productId" });
			}
			// @ts-expect-error a Label has no field productId
			Label.query().with(Label.product);
		};
		expect(check).toBeTypeOf("function");
	});
});
