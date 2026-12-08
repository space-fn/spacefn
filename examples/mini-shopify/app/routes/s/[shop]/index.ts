// A shop's storefront at /s/:shop. Its queries and commands name the shop, and the server
// runs them on that shop's own database.
import { Schema } from "effect";
import { Command, Head, UiSchema } from "effect/ui";
import { Page } from "spacefn/ui";
import { Ui } from "spacefn/ui/kit";

import { frame, shopHref } from "#lib/ui/frame.ts";
import { AddProduct, formatPrice, ListProducts, SellProduct } from "#modules/catalog/api.ts";
import { FindShop, ListShops } from "#modules/shops/api.ts";
import { CurrentUser, SignOut } from "#modules/users/api.ts";
import { Visit } from "#modules/users/visit.ts";
import { AppRoute } from "#space/ui/routes.ts";

const ProductField = Schema.Literals(["name", "price", "stock"]);

const Toast = Schema.Struct({
	id: Schema.String,
	title: Schema.String,
	variant: Schema.Literals(["success", "error"]),
});

const Message = UiSchema.TaggedEnum({
	Shell: { shell: Ui.Shell.state },
	ClickedSignOut: {},
	SignedOut: {},
	UpdatedField: { field: ProductField, value: Schema.String },
	SubmittedProduct: {},
	ClickedSell: { id: Schema.Number, name: Schema.String },
	Done: { title: Schema.String },
	Rejected: {},
	Dismissed: {},
});

const INVALID = "Give the product a name, a price and how many are in stock.";

let toasts = 0;
const toast = (title: string, variant: "success" | "error") => ({
	id: String(++toasts),
	title,
	variant,
});

/** A Command whose result the page flashes as a toast. */
const flash = (title: string) =>
	Command.match({ onSuccess: () => Message.Done({ title }), onFailure: () => Message.Rejected() });

// The shop is the page's param: FindShop loads it, and a shop that isn't there is a 404.
export default Page.params({ shop: FindShop })
	.model(
		Schema.Struct({
			shell: Ui.Shell.state,
			name: Schema.String,
			price: Schema.String,
			stock: Schema.String,
			invalid: Schema.Boolean,
			toast: Schema.NullOr(Toast),
		}),
	)
	.message(Message)
	.queries({
		products: { query: ListProducts, args: ($) => ({ shop: $.props.params.shop.slug }) },
		shops: { query: ListShops, args: () => ({}) },
		me: { query: CurrentUser, args: () => ({}) },
	})
	.make({
		init: () => ({
			shell: Ui.Shell.init,
			name: "",
			price: "",
			stock: "1",
			invalid: false,
			toast: null,
		}),
		update: {
			Shell: ($, { shell }) =>
				Ui.Shell.update($.model.shell, shell, $.evolve({ shell: () => shell })),
			ClickedSignOut: ($) =>
				$.run(
					SignOut.make().pipe(
						Command.match({
							onSuccess: () => Message.SignedOut(),
							onFailure: () => Message.SignedOut(),
						}),
					),
				),
			SignedOut: ($) => $.run(Visit.make({ to: "/" })),
			UpdatedField: ($, { field, value }) => $.set({ ...$.model, [field]: value }),
			SubmittedProduct: ($) => {
				const name = $.model.name.trim();
				const price = Math.round(Number($.model.price) * 100);
				const stock = Math.trunc(Number($.model.stock));
				if (name === "" || $.model.price.trim() === "" || !(price >= 0) || !(stock >= 0))
					return $.set({ ...$.model, invalid: true });
				const shop = $.props.params.shop.slug;
				return $.set({ ...$.model, name: "", price: "", stock: "1", invalid: false }).run(
					AddProduct.make({ shop, name, price, stock }).pipe(flash(`Added ${name}`)),
				);
			},
			ClickedSell: ($, { id, name }) =>
				$.run(
					SellProduct.make({ shop: $.props.params.shop.slug, id }).pipe(flash(`Sold one ${name}`)),
				),
			Done: ($, { title }) => $.evolve({ toast: () => toast(title, "success") }),
			Rejected: ($) => $.evolve({ toast: () => toast("That didn't go through.", "error") }),
			Dismissed: ($) => $.evolve({ toast: () => null }),
		},
		subscriptions: ($) => [Ui.Shell.shortcut($.model.shell, (shell) => Message.Shell({ shell }))],
		head: ({ props }) => [Head.title(props.params.shop.name)],
		view: (h, { shell, name, price, stock, invalid, toast }) => {
			const shop = h.props.params.shop;
			const control = (
				field: typeof ProductField.Type,
				label: string,
				value: string,
				mode: string,
			) => {
				const id = h.id(`product-${field}`);
				return Ui.field(h).children(
					Ui.fieldLabel(h, { for: id }).children(label),
					Ui.input(h, { id, name: field, invalid: invalid && value.trim() === "" })
						.attrs({ inputmode: mode })
						.value(value)
						.on("input", ({ value }) => Message.UpdatedField({ field, value })),
				);
			};
			return frame(h, {
				shops: h.queries.shops,
				user: h.queries.me,
				onSignOut: Message.ClickedSignOut(),
				current: shopHref(shop.slug),
				breadcrumbs: [{ label: "Shops", href: AppRoute.Index.href() }, { label: shop.name }],
				state: shell,
				onChange: (next) => Message.Shell({ shell: next }),
				toasts: toast ? [toast] : [],
				onDismiss: () => Message.Dismissed(),
			}).children(
				h.div.class("dashboard").children(
					h.header.class("dashboard-head").children(h.h1.children(shop.name)),
					Ui.Table.view(h, h.queries.products, {
						caption: `What ${shop.name} sells`,
						empty: "No products yet: add the first one below.",
						columns: {
							name: "Product",
							price: { header: "Price", align: "end", cell: (p) => formatPrice(p.price) },
							stock: {
								header: "Stock",
								align: "end",
								cell: (p) =>
									p.stock === 0
										? Ui.badge(h, { variant: "destructive" }).children("Sold out")
										: `${p.stock} left`,
							},
							id: {
								header: "Sell",
								align: "end",
								cell: (p) =>
									Ui.button(h, { variant: "outline", size: "sm" })
										.attrs({
											disabled: p.stock === 0 ? "" : undefined,
											"aria-label": `Sell one ${p.name}`,
										})
										.on("click", Message.ClickedSell({ id: p.id, name: p.name }))
										.children("Sell one"),
							},
						},
					}),
					Ui.card(h).children(
						Ui.cardHeader(h).children(Ui.cardTitle(h).children("Add a product")),
						Ui.cardContent(h).children(
							h.form
								.class("ui-form", "product-form")
								.attr("novalidate", "")
								.on("submit", Message.SubmittedProduct())
								.children(
									invalid
										? Ui.alert(h, { variant: "destructive" })
												.attr("role", "alert")
												.children(Ui.alertDescription(h).children(INVALID))
										: null,
									control("name", "Product", name, "text"),
									control("price", "Price, in dollars", price, "decimal"),
									control("stock", "In stock", stock, "numeric"),
									Ui.button(h, { type: "submit" }).children("Add product"),
								),
						),
					),
				),
			);
		},
	});
