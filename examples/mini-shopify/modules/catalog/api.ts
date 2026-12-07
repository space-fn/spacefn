// A shop's products, as its storefront sees them. The browser imports this file too,
// so it only declares them: api.server.ts beside it implements them on the server.
// Each names its shop: the server runs it on that shop's own database.
import { Schema } from "effect";
import { Command, Query } from "spacefn/ui";

export const Product = Schema.Struct({
	id: Schema.Number,
	name: Schema.String,
	/** In cents. */
	price: Schema.Number,
	stock: Schema.Number,
});
export type Product = typeof Product.Type;

export const ListProducts = Query.make("ListProducts", {
	payload: { shop: Schema.String },
	success: Schema.Array(Product),
	access: "anyone",
	staleTime: "10 seconds",
});

export const AddProduct = Command.make("AddProduct", {
	payload: {
		shop: Schema.String,
		name: Schema.NonEmptyString,
		/** In cents. */
		price: Schema.Int,
		stock: Schema.Int,
	},
	access: "anyone",
	invalidates: ({ shop }) => [ListProducts.entry({ shop })],
});

/** One sold: one fewer in stock, if there's one left. */
export const SellProduct = Command.make("SellProduct", {
	payload: { shop: Schema.String, id: Schema.Number },
	access: "anyone",
	invalidates: ({ shop }) => [ListProducts.entry({ shop })],
});

export const formatPrice = (cents: number) => `$${(cents / 100).toFixed(2)}`;
