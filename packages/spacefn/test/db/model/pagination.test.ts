import { describe, expect, it } from "@effect/vitest";
import { DateTime, Effect, Exit } from "effect";

import { dialects, Product, ProductFactory, Tag } from "./fixture.ts";

const now = DateTime.makeUnsafe("2026-01-01T00:00:00Z");

/** Products priced 100, 200, … in order of their ids. */
const priced = (count: number) =>
	Effect.forEach(
		Array.from({ length: count }, (_, i) => (i + 1) * 100),
		(price) => ProductFactory.create({ price }),
	);

describe.each(dialects)("Scopes and paginate on $name", ({ layer }) => {
	it.live(
		"applies Scopes with pipe, after or before other parts of the query",
		() =>
			Effect.gen(function* () {
				// Prices 100 to 500; the even ones are published.
				const products = yield* priced(5);
				for (const product of products.filter((p) => p.price % 200 === 0))
					yield* product.update({ publishedAt: now });

				const published = yield* Product.query()
					.pipe(Product.published)
					.orderBy(Product.id.asc())
					.get();
				expect(published.map((p) => p.price)).toEqual([200, 400]);

				const cheap = yield* Product.query()
					.orderBy(Product.price.desc())
					.with(Product.tags)
					.pipe(Product.published, Product.cheaperThan(300))
					.get();
				expect(cheap.map((p) => [p.price, p.tags.length])).toEqual([[200, 0]]);
				expect(yield* Product.query().pipe(Product.cheaperThan(300)).count()).toBe(2);
			}).pipe(Effect.provide(layer())),
		30_000,
	);

	it.live(
		"gives a Paginated result: a page of rows and the count of them all",
		() =>
			Effect.gen(function* () {
				yield* priced(7);
				const page = (n: number) =>
					Product.query()
						.orderBy(Product.id.asc())
						.with(Product.tags)
						.paginate({ page: n, perPage: 3 });

				const second = yield* page(2);
				expect(second.rows.map((p) => p.price)).toEqual([400, 500, 600]);
				expect(second.rows[0]!.tags).toEqual([]);
				expect({ ...second, rows: undefined }).toEqual({
					rows: undefined,
					total: 7,
					page: 2,
					perPage: 3,
					pages: 3,
				});
				expect((yield* page(3)).rows).toHaveLength(1);
				expect((yield* page(4)).rows).toEqual([]);

				const none = yield* Tag.query().paginate({ page: 1, perPage: 10 });
				expect(none).toEqual({ rows: [], total: 0, page: 1, perPage: 10, pages: 0 });

				const filtered = yield* Product.query()
					.pipe(Product.cheaperThan(300))
					.paginate({ page: 1, perPage: 1 });
				expect([filtered.total, filtered.pages]).toEqual([2, 2]);

				const bad = yield* Effect.exit(Product.query().paginate({ page: 0, perPage: 3 }));
				expect(Exit.isFailure(bad) && !Exit.hasFails(bad)).toBe(true);
			}).pipe(Effect.provide(layer())),
		30_000,
	);
});

describe("Scope types", () => {
	it("takes only Scopes of the query's Model", () => {
		const check = () => {
			// @ts-expect-error a Product Scope on a query of Tags
			Tag.query().pipe(Product.published);
			Product.query().pipe(Product.published, Product.cheaperThan(300));
		};
		expect(check).toBeTypeOf("function");
	});
});
