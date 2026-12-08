import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Option, Schema, Stream } from "effect";

import * as Model from "../../../src/db/model/index.ts";
import { CatalogDb, dialects, Product, ProductFactory, Review, Tag } from "./fixture.ts";

const bodies = (rows: readonly { readonly body: string }[]) => rows.map((r) => r.body);

describe.each(dialects)("soft deletes on $name", ({ layer }) => {
	it.live(
		"trashes, hides, shows, restores and force-deletes rows",
		() =>
			Effect.gen(function* () {
				const mug = yield* ProductFactory.create();
				const [a, b, c] = yield* Effect.forEach(["a", "b", "c"], (body) =>
					Review.create({ productId: mug.id, body }),
				);
				expect(a!.deletedAt).toBeNull();

				yield* b!.delete();
				// Deleting it again keeps the time it was deleted.
				const [trashed] = yield* Review.query().onlyTrashed().get();
				yield* b!.delete();
				const [again] = yield* Review.query().onlyTrashed().get();
				expect(again!.deletedAt).toEqual(trashed!.deletedAt);
				expect(trashed!.deletedAt).not.toBeNull();

				const order = Review.id.asc();
				expect(bodies(yield* Review.query().orderBy(order).get())).toEqual(["a", "c"]);
				expect(bodies(yield* Review.query().withTrashed().orderBy(order).get())).toEqual([
					"a",
					"b",
					"c",
				]);
				expect(bodies(yield* Review.query().onlyTrashed().get())).toEqual(["b"]);
				expect(Option.isNone(yield* Review.find(b!.id))).toBe(true);
				expect(yield* Review.query().count()).toBe(2);
				expect(yield* Review.query().withTrashed().count()).toBe(3);
				expect(yield* Review.query().max(Review.id)).toEqual(Option.some(c!.id));
				expect(yield* Review.query().onlyTrashed().exists()).toBe(true);
				expect(yield* Review.query().pluck(Review.body)).toHaveLength(2);
				const chunks = yield* Stream.runCollect(Review.query().chunk(1));
				expect(chunks.flat().map((r) => r.body)).toEqual(["a", "c"]);

				const restored = yield* b!.restore();
				expect(restored.deletedAt).toBeNull();
				expect(yield* Review.query().count()).toBe(3);

				yield* c!.forceDelete();
				expect(yield* Review.query().withTrashed().count()).toBe(2);
				const gone = yield* Effect.exit(c!.restore());
				expect(Exit.isFailure(gone)).toBe(true);
			}).pipe(Effect.provide(layer())),
		30_000,
	);

	it.live(
		"soft-deletes in bulk, and restores and force-deletes the Trashed",
		() =>
			Effect.gen(function* () {
				const mug = yield* ProductFactory.create();
				yield* Effect.forEach(["a", "b", "c"], (body) =>
					Review.create({ productId: mug.id, body }),
				);
				expect(yield* Review.query().where(Review.body.ne("a")).delete()).toBe(2);
				// Trashed rows are left as they are.
				expect(yield* Review.query().withTrashed().delete()).toBe(1);
				expect(yield* Review.query().withTrashed().count()).toBe(3);
				// A bulk update leaves Trashed rows alone too.
				expect(yield* Review.query().update({ body: "x" })).toBe(0);

				expect(yield* Review.query().onlyTrashed().where(Review.body.eq("a")).restore()).toBe(1);
				expect(bodies(yield* Review.query().get())).toEqual(["a"]);
				expect(yield* Review.query().onlyTrashed().forceDelete()).toBe(2);
				expect(yield* Review.query().withTrashed().count()).toBe(1);
			}).pipe(Effect.provide(layer())),
		30_000,
	);

	it.live(
		"leaves Trashed rows out of relations loaded with .with",
		() =>
			Effect.gen(function* () {
				const mug = yield* ProductFactory.create();
				const [kept, trashed] = yield* Effect.forEach(["kept", "trashed"], (body) =>
					Review.create({ productId: mug.id, body }),
				);
				const [red, blue] = yield* Effect.forEach(["red", "blue"], (name) => Tag.create({ name }));
				yield* Product.tags.attach(mug, [red!.id, blue!.id]);
				yield* trashed!.delete();
				yield* blue!.delete();

				const loaded = yield* Product.query()
					.with(Product.reviews, Product.tags)
					.where(Product.id.eq(mug.id))
					.firstOrFail();
				expect(bodies(loaded.reviews)).toEqual(["kept"]);
				expect(loaded.tags.map((t) => t.name)).toEqual(["red"]);
				// Deleting a parent never cascades, and a child keeps its parent.
				const review = yield* Review.query()
					.with(Review.product)
					.where(Review.id.eq(kept!.id))
					.firstOrFail();
				expect(Option.isSome(review.product)).toBe(true);
			}).pipe(Effect.provide(layer())),
		30_000,
	);

	it.live(
		"upsert updates a Trashed row and leaves it Trashed",
		() =>
			Effect.gen(function* () {
				const red = yield* Tag.create({ name: "red" });
				yield* red.delete();
				const upserted = yield* Tag.upsert({ name: "red" }, { on: [Tag.columns.name] });
				expect(upserted.id).toBe(red.id);
				expect(upserted.deletedAt).not.toBeNull();
				expect(yield* Tag.query().count()).toBe(0);
			}).pipe(Effect.provide(layer())),
		30_000,
	);
});

describe("soft delete types", () => {
	it("is a type error without a deletedAt field, or on a Model that doesn't soft-delete", () => {
		const check = () => {
			Model.Class<{}>("NoDeletedAt")(
				{ id: Model.Id, name: Schema.String },
				// @ts-expect-error softDeletes needs a deletedAt field
				{ table: "tags", db: CatalogDb, softDeletes: true },
			);
			// @ts-expect-error a Product isn't soft-deleting
			Product.query().withTrashed();
			// @ts-expect-error a Product isn't soft-deleting
			Product.query().onlyTrashed();
			const restore = (product: Product, tag: Tag) => {
				// @ts-expect-error a Product isn't soft-deleting
				product.restore();
				return tag.restore();
			};
			return restore;
		};
		expect(check).toBeTypeOf("function");
	});
});
