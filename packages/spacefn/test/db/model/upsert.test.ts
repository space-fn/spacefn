import { describe, expect, it } from "@effect/vitest";
import { DateTime, Effect } from "effect";
import { Statement } from "effect/sql";

import { dialects, Product, Tag } from "./fixture.ts";

const input = (price: number) => ({ sku: "mug", name: "Mug", price, publishedAt: null });

describe.each(dialects)("upsert on $name", ({ layer }) => {
	it.live(
		"inserts a row, then updates it on a clash, in one statement each",
		() =>
			Effect.gen(function* () {
				const statements: string[] = [];
				const counting = Effect.provideService(Statement.CurrentTransformer, (statement) =>
					Effect.sync(() => (statements.push(statement.compile()[0]), statement)),
				);
				const inserted = yield* counting(Product.upsert(input(100), { on: [Product.sku] }));
				expect(inserted.price).toBe(100);
				const updated = yield* counting(
					Product.upsert({ ...input(250), name: "Big mug" }, { on: [Product.sku] }),
				);
				expect(statements).toHaveLength(2);
				expect(updated.id).toBe(inserted.id);
				expect([updated.name, updated.price]).toEqual(["Big mug", 250]);
				// createdAt stays; updatedAt sets itself.
				expect(DateTime.toEpochMillis(updated.createdAt)).toBe(
					DateTime.toEpochMillis(inserted.createdAt),
				);
				expect(DateTime.toEpochMillis(updated.updatedAt)).toBeGreaterThanOrEqual(
					DateTime.toEpochMillis(inserted.updatedAt),
				);
				expect(yield* Product.query().count()).toBe(1);
			}).pipe(Effect.provide(layer())),
		30_000,
	);

	it.live(
		"updates only the columns `update` names",
		() =>
			Effect.gen(function* () {
				yield* Product.upsert(input(100), { on: [Product.sku] });
				const kept = yield* Product.upsert(
					{ ...input(300), name: "Renamed" },
					{ on: [Product.sku], update: [Product.price] },
				);
				expect([kept.name, kept.price]).toEqual(["Mug", 300]);
				// With nothing to update, it still gives the row.
				const same = yield* Product.upsert(
					{ ...input(999), name: "Other" },
					{ on: [Product.sku], update: [] },
				);
				expect([same.name, same.price]).toEqual(["Mug", 300]);
			}).pipe(Effect.provide(layer())),
		30_000,
	);
});

describe("upsert types", () => {
	it("takes the Model's own columns", () => {
		const check = () => {
			// @ts-expect-error a Tag column on a Product
			Product.upsert(input(1), { on: [Tag.columns.name] });
			// @ts-expect-error on needs a column
			Product.upsert(input(1), { on: [] });
		};
		expect(check).toBeTypeOf("function");
	});
});
