import { describe, expect, it } from "@effect/vitest";
import { DateTime, Effect, Exit, Option, Stream } from "effect";
import { Statement } from "effect/sql";

import { dialects, Product, ProductFactory, Tag } from "./fixture.ts";

/** Products priced 100, 200, … in order of their ids. */
const priced = (count: number) =>
	Effect.forEach(
		Array.from({ length: count }, (_, i) => (i + 1) * 100),
		(price) => ProductFactory.create({ price }),
	);

const dies = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
	Effect.map(Effect.exit(effect), (exit) => Exit.isFailure(exit) && !Exit.hasFails(exit));

describe.each(dialects)("aggregates, bulk writes and chunk on $name", ({ layer }) => {
	it.live(
		"sums, averages and finds the extremes of a column",
		() =>
			Effect.gen(function* () {
				expect(yield* Product.query().sum(Product.price)).toBe(0);
				expect(yield* Product.query().avg(Product.price)).toEqual(Option.none());
				expect(yield* Product.query().max(Product.price)).toEqual(Option.none());
				expect(yield* Product.query().exists()).toBe(false);

				yield* priced(4);
				const cheap = Product.query().where(Product.price.lte(300));
				expect(yield* cheap.sum(Product.price)).toBe(600);
				expect(yield* cheap.avg(Product.price)).toEqual(Option.some(200));
				expect(yield* cheap.min(Product.price)).toEqual(Option.some(100));
				expect(yield* Product.query().max(Product.price)).toEqual(Option.some(400));
				expect(yield* cheap.exists()).toBe(true);
				expect(yield* Product.query().where(Product.price.gt(1000)).exists()).toBe(false);
				expect(
					yield* Product.query().orderBy(Product.price.desc()).limit(2).pluck(Product.price),
				).toEqual([400, 300]);

				// A nullable column's extremes leave out nulls, and decode with the field's schema.
				const at = DateTime.makeUnsafe("2026-03-01T00:00:00Z");
				expect(yield* Product.query().min(Product.publishedAt)).toEqual(Option.none());
				yield* (yield* Product.findOrFail((yield* Product.query().pluck(Product.id))[0]!)).update({
					publishedAt: at,
				});
				expect(yield* Product.query().min(Product.publishedAt)).toEqual(Option.some(at));
			}).pipe(Effect.provide(layer())),
		30_000,
	);

	it.live(
		"updates and deletes in one statement each, and gives the count",
		() =>
			Effect.gen(function* () {
				const [first] = yield* priced(4);
				const statements: string[] = [];
				const counting = Effect.provideService(Statement.CurrentTransformer, (statement) =>
					Effect.sync(() => (statements.push(statement.compile()[0]), statement)),
				);
				const changed = yield* counting(
					Product.query().where(Product.price.gte(300)).update({ price: 0, name: "Sale" }),
				);
				expect(changed).toBe(2);
				expect(statements).toHaveLength(1);
				const sale = yield* Product.query().where(Product.columns.name.eq("Sale")).get();
				expect(sale.map((p) => p.price)).toEqual([0, 0]);
				// updatedAt sets itself.
				expect(
					sale.every(
						(p) => DateTime.toEpochMillis(p.updatedAt) >= DateTime.toEpochMillis(first!.updatedAt),
					),
				).toBe(true);

				expect(yield* Product.query().where(Product.price.gt(1000)).update({ price: 1 })).toBe(0);
				expect(yield* counting(Product.query().where(Product.price.eq(0)).delete())).toBe(2);
				expect(statements).toHaveLength(2);
				expect(yield* Product.query().count()).toBe(2);
				expect(yield* Product.query().delete()).toBe(2);

				expect(yield* dies(Product.query().limit(1).delete())).toBe(true);
				expect(yield* dies(Product.query().orderBy(Product.id.asc()).update({ price: 1 }))).toBe(
					true,
				);
				expect(yield* dies(Tag.query().update({}))).toBe(true);
			}).pipe(Effect.provide(layer())),
		30_000,
	);

	it.live(
		"chunks rows by primary key, one query a batch",
		() =>
			Effect.gen(function* () {
				yield* priced(7);
				const batches = yield* Stream.runCollect(
					Product.query().where(Product.price.gt(100)).with(Product.tags).chunk(3),
				);
				expect(Array.from(batches, (rows) => rows.map((p) => p.price))).toEqual([
					[200, 300, 400],
					[500, 600, 700],
				]);
				expect(batches[0]![0]!.tags).toEqual([]);
				expect(Array.from(yield* Stream.runCollect(Tag.query().chunk(10)))).toEqual([]);
				expect(
					yield* dies(Stream.runCollect(Product.query().orderBy(Product.price.desc()).chunk(3))),
				).toBe(true);
			}).pipe(Effect.provide(layer())),
		30_000,
	);
});

describe("aggregate types", () => {
	it("takes only the query's own columns, and sums only numbers", () => {
		const check = () => {
			// @ts-expect-error a Tag column on a query of Products
			Product.query().max(Tag.name);
			// @ts-expect-error sku is a string
			Product.query().sum(Product.sku);
			// @ts-expect-error a Product has no field color
			Product.query().update({ color: "red" });
		};
		expect(check).toBeTypeOf("function");
	});
});
