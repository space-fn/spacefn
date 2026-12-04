// A shop's storefront at /s/:shop. Its queries and commands name the shop, and the server
// runs them on that shop's own database.
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Component, Head, UiSchema } from "effect/ui";
import { Page } from "spacefn/ui";

import { AddProduct, formatPrice, ListProducts, SellProduct } from "#modules/catalog/api.ts";
import { FindShop } from "#modules/shops/api.ts";
import { AppRoute } from "#space/ui/routes.ts";

const Message = UiSchema.TaggedEnum({
	UpdatedField: { field: Schema.Literals(["name", "price", "stock"]), value: Schema.String },
	SubmittedProduct: {},
	ClickedSell: { id: Schema.Number },
	Rejected: {},
});

const INVALID = "Give the product a name, a price and how many are in stock.";

/** A Command whose failure the page shows as the form's alert. */
const orRejected = Command.match({
	onSuccess: () => Component.noop,
	onFailure: () => Message.Rejected(),
});

// The shop is the page's param: FindShop loads it, and a shop that isn't there is a 404.
export default Page.params({ shop: FindShop })
	.model(
		Schema.Struct({
			name: Schema.String,
			price: Schema.String,
			stock: Schema.String,
			alert: Schema.String,
		}),
	)
	.message(Message)
	.queries({
		products: { query: ListProducts, args: ($) => ({ shop: $.props.params.shop.slug }) },
	})
	.make({
		init: () => ({ name: "", price: "", stock: "1", alert: "" }),
		update: {
			UpdatedField: ($, { field, value }) => $.set({ ...$.model, [field]: value }),
			SubmittedProduct: ($) => {
				const name = $.model.name.trim();
				const price = Math.round(Number($.model.price) * 100);
				const stock = Math.trunc(Number($.model.stock));
				if (name === "" || $.model.price.trim() === "" || !(price >= 0) || !(stock >= 0))
					return $.set({ ...$.model, alert: INVALID });
				const shop = $.props.params.shop.slug;
				return $.set({ name: "", price: "", stock: "1", alert: "" }).run(
					AddProduct.make({ shop, name, price, stock }).pipe(orRejected),
				);
			},
			ClickedSell: ($, { id }) =>
				$.run(SellProduct.make({ shop: $.props.params.shop.slug, id }).pipe(orRejected)),
			Rejected: ($) => $.evolve({ alert: () => INVALID }),
		},
		head: ({ props }) => [Head.title(props.params.shop.name)],
		view: (h, { name, price, stock, alert }) =>
			h.main.children(
				h.p.children(h.a.attr("href", AppRoute.Index.href()).children("All shops")),
				h.h1.children(h.props.params.shop.name),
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
