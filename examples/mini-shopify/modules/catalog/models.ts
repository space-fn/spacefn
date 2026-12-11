import { Schema } from "effect";
import { Model } from "spacefn";

import { ShopDb } from "#config/db.ts";

/** A product, in its shop's own database. */
export class Product extends Model.Class<Product>("Product")(
	{
		id: Model.Id,
		name: Schema.String,
		/** In cents. */
		price: Schema.Number,
		stock: Schema.Number,
	},
	{ table: "products", db: ShopDb },
) {}

export const ProductFactory = Model.factory(Product, {
	definition: (n) => ({ name: `Product ${n}`, price: 1000 + n * 50, stock: 10 }),
	states: { soldOut: { stock: 0 } },
});
