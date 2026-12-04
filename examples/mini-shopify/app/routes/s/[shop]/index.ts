// A shop's storefront at /s/:shop. Its queries and commands name the shop, and the server
// runs them on that shop's own database.
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Head, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { AddProduct, formatPrice, ListProducts, SellProduct } from "#modules/catalog/api.ts";
import { FindShop } from "#modules/shops/api.ts";
import { AppRoute } from "#space/ui/routes.ts";

const Message = UiSchema.TaggedEnum({
	UpdatedField: { field: Schema.Literals(["name", "price", "stock"]), value: Schema.String },
	SubmittedProduct: {},
	ClickedSell: { id: Schema.Number },
});

const INVALID = "Give the product a name, a price and how many are in stock.";

export default Html.component({
	name: "StorefrontPage",
	props: Schema.Struct({ route: AppRoute.cases.SShop }),
	model: Schema.Struct({
		name: Schema.String,
		price: Schema.String,
		stock: Schema.String,
		alert: Schema.String,
	}),
	message: Message,
	queries: {
		shop: { query: FindShop, args: ($) => ({ slug: $.props.route.params.shop }) },
		products: { query: ListProducts, args: ($) => ({ shop: $.props.route.params.shop }) },
	},
}).make({
	init: () => ({ name: "", price: "", stock: "1", alert: "" }),
	update: {
		UpdatedField: ($, { field, value }) => $.set({ ...$.model, [field]: value }),
		SubmittedProduct: ($) => {
			const name = $.model.name.trim();
			const price = Math.round(Number($.model.price) * 100);
			const stock = Math.trunc(Number($.model.stock));
			if (name === "" || $.model.price.trim() === "" || !(price >= 0) || !(stock >= 0))
				return $.set({ ...$.model, alert: INVALID });
			const shop = $.props.route.params.shop;
			return $.set({ name: "", price: "", stock: "1", alert: "" }).run(
				AddProduct.make({ shop, name, price, stock }),
			);
		},
		ClickedSell: ($, { id }) => $.run(SellProduct.make({ shop: $.props.route.params.shop, id })),
	},
	head: ({ queries }) => [
		Head.title(
			AsyncResult.getOrElse(
				AsyncResult.map(queries.shop, (shop) => shop.name),
				() => "Shop",
			),
		),
	],
	view: (h, { name, price, stock, alert }) =>
		h.main.children(
			h.p.children(h.a.attr("href", AppRoute.Index.href()).children("All shops")),
			AsyncResult.match(h.queries.shop, {
				onInitial: () => h.h1.children("…"),
				onFailure: () => h.h1.children("No such shop"),
				onSuccess: ({ value }) => h.h1.children(value.name),
			}),
			AsyncResult.match(h.queries.products, {
				onInitial: () => h.p.children("Loading…"),
				onFailure: () => h.p.attr("role", "alert").children("Couldn't load the products."),
				onSuccess: ({ value }) =>
					h.table.children(
						h.tbody.children(
							...value.map((product) =>
								h.tr.children(
									h.td.children(product.name),
									h.td.children(formatPrice(product.price)),
									h.td.children(`${product.stock} left`),
									h.td.children(
										product.stock === 0
											? h.button.attr("disabled", "").children("Sell one")
											: h.button
													.on("click", Message.ClickedSell({ id: product.id }))
													.children("Sell one"),
									),
								),
							),
						),
					),
			}),
			h.form.on("submit", Message.SubmittedProduct()).children(
				h.input
					.attr("placeholder", "Product")
					.value(name)
					.on("input", ({ value }) => Message.UpdatedField({ field: "name", value })),
				h.input
					.attr("placeholder", "Price")
					.attr("inputmode", "decimal")
					.value(price)
					.on("input", ({ value }) => Message.UpdatedField({ field: "price", value })),
				h.input
					.attr("placeholder", "Stock")
					.attr("inputmode", "numeric")
					.value(stock)
					.on("input", ({ value }) => Message.UpdatedField({ field: "stock", value })),
				h.button.attr("type", "submit").children("Add"),
			),
			alert ? h.p.attr("role", "alert").children(alert) : null,
		),
});
