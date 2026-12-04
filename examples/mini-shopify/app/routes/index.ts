// The platform's home at /: every shop, and opening a new one. Opening one runs
// CreateShop on the server, then goes to the new shop's storefront.
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { CreateShop, ListShops, Slug } from "#modules/shops/api.ts";
import { AppRoute } from "#space/ui/routes.ts";

const Navigation = Router.navigable(AppRoute);

const Message = UiSchema.TaggedEnum({
	UpdatedName: { value: Schema.String },
	UpdatedSlug: { value: Schema.String },
	SubmittedShop: {},
	OpenedShop: { slug: Schema.String },
	Refused: { message: Schema.String },
});

const INVALID = "Give the shop a name, and an address of lowercase letters, digits and dashes.";

export default Html.component({
	name: "ShopsPage",
	model: Schema.Struct({ name: Schema.String, slug: Schema.String, alert: Schema.String }),
	message: Message,
	queries: { shops: { query: ListShops, args: () => ({}) } },
}).make({
	init: () => ({ name: "", slug: "", alert: "" }),
	update: {
		UpdatedName: ($, { value }) => $.set({ ...$.model, name: value }),
		UpdatedSlug: ($, { value }) => $.set({ ...$.model, slug: value }),
		SubmittedShop: ($) => {
			const name = $.model.name.trim();
			const slug = $.model.slug.trim();
			if (name === "" || !Schema.is(Slug)(slug)) return $.set({ ...$.model, alert: INVALID });
			return $.set({ ...$.model, alert: "" }).run(
				CreateShop.make({ slug, name }).pipe(
					Command.match({
						onSuccess: () => Message.OpenedShop({ slug }),
						onFailure: ({ message }) => Message.Refused({ message }),
					}),
				),
			);
		},
		OpenedShop: ($, { slug }) =>
			$.set({ name: "", slug: "", alert: "" }).run(
				Navigation.SShop.push({ params: { shop: slug } }).pipe(Command.asNoop),
			),
		Refused: ($, { message }) => $.set({ ...$.model, alert: message }),
	},
	view: (h, { name, slug, alert }) =>
		h.main.children(
			h.h1.children("Shops"),
			AsyncResult.match(h.queries.shops, {
				onInitial: () => h.p.children("Loading…"),
				onFailure: () => h.p.attr("role", "alert").children("Couldn't load the shops."),
				onSuccess: ({ value }) =>
					h.ul.children(
						...value.map((shop) =>
							h.li.children(
								h.a
									.attr("href", AppRoute.SShop.href({ params: { shop: shop.slug } }))
									.children(shop.name),
							),
						),
					),
			}),
			h.form.on("submit", Message.SubmittedShop()).children(
				h.input
					.attr("placeholder", "Name")
					.value(name)
					.on("input", ({ value }) => Message.UpdatedName({ value })),
				h.input
					.attr("placeholder", "address, e.g. acme")
					.value(slug)
					.on("input", ({ value }) => Message.UpdatedSlug({ value })),
				h.button.attr("type", "submit").children("Open a shop"),
			),
			alert ? h.p.attr("role", "alert").children(alert) : null,
		),
});
