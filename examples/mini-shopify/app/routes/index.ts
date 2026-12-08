// The platform's home at /: every shop, a picker that jumps to one, and opening a new
// one. Opening one runs CreateShop on the server, then goes to the new shop's storefront.
import { Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Router, UiSchema } from "effect/ui";
import { Form, Page } from "spacefn/ui";
import { Ui } from "spacefn/ui/kit";

import { frame, shopHref } from "#lib/ui/frame.ts";
import { CreateShop, ListShops } from "#modules/shops/api.ts";
import { CurrentUser, SignOut } from "#modules/users/api.ts";
import { Visit } from "#modules/users/visit.ts";
import { AppRoute } from "#space/ui/routes.ts";

const Navigation = Router.navigable(AppRoute);

const ShopForm = Form.of(CreateShop, {
	required: { name: "Give the shop a name", slug: "Give the shop an address" },
});

const Field = Schema.Literals(["slug", "name"]);

const Message = UiSchema.TaggedEnum({
	Shell: { shell: Ui.Shell.state },
	ClickedSignOut: {},
	SignedOut: {},
	Changed: { field: Field, value: Schema.String },
	Left: { field: Field },
	Submitted: {},
	OpenedShop: { slug: Schema.String },
	Refused: { message: Schema.String },
	Jump: { open: Schema.Boolean, text: Schema.String },
	Jumped: { slug: Schema.NullOr(Schema.String) },
});

export default Page.model(
	Schema.Struct({
		shell: Ui.Shell.state,
		form: ShopForm.State,
		sending: Schema.Boolean,
		alert: Schema.String,
		jump: Schema.Struct({ open: Schema.Boolean, text: Schema.String }),
	}),
)
	.message(Message)
	.queries({
		shops: { query: ListShops, args: () => ({}) },
		me: { query: CurrentUser, args: () => ({}) },
	})
	.make({
		init: () => ({
			shell: Ui.Shell.init,
			form: ShopForm.init({ slug: "", name: "" }),
			sending: false,
			alert: "",
			jump: { open: false, text: "" },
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
			Changed: ($, { field, value }) => $.evolve({ form: ShopForm.change(field, value) }),
			Left: ($, { field }) => $.evolve({ form: ShopForm.blur(field) }),
			Submitted: ($) => {
				const form = ShopForm.submit($.model.form);
				return Option.match(ShopForm.check(form).value, {
					onNone: () => $.set({ ...$.model, form }),
					onSome: (payload) =>
						$.model.sending
							? $.model
							: $.set({ ...$.model, form, sending: true, alert: "" }).run(
									CreateShop.make(payload).pipe(
										Command.match({
											onSuccess: () => Message.OpenedShop({ slug: payload.slug }),
											onFailure: (error) =>
												Message.Refused({
													message:
														error._tag === "FieldErrors"
															? "Check the fields above."
															: error.message,
												}),
										}),
									),
								),
				});
			},
			OpenedShop: ($, { slug }) =>
				$.set({
					...$.model,
					form: ShopForm.init({ slug: "", name: "" }),
					sending: false,
					alert: "",
				}).run(Navigation.SShop.push({ params: { shop: slug } }).pipe(Command.asNoop)),
			Refused: ($, { message }) => $.set({ ...$.model, sending: false, alert: message }),
			Jump: ($, jump) => $.evolve({ jump: () => jump }),
			Jumped: ($, { slug }) =>
				slug === null
					? $.model
					: $.evolve({ jump: () => ({ open: false, text: "" }) }).run(
							Navigation.SShop.push({ params: { shop: slug } }).pipe(Command.asNoop),
						),
		},
		subscriptions: ($) => [Ui.Shell.shortcut($.model.shell, (shell) => Message.Shell({ shell }))],
		view: (h, { shell, form, sending, alert, jump }) =>
			frame(h, {
				shops: h.queries.shops,
				user: h.queries.me,
				onSignOut: Message.ClickedSignOut(),
				current: AppRoute.Index.href(),
				state: shell,
				onChange: (next) => Message.Shell({ shell: next }),
			}).children(
				h.div.class("dashboard").children(
					h.header.class("dashboard-head").children(
						h.h1.children("Shops"),
						Ui.combobox(h, {
							key: "jump",
							open: jump.open,
							value: null,
							inputValue: jump.text,
							label: "Jump to a shop",
							placeholder: "Jump to a shop…",
							empty: "No shop by that name.",
							items: Option.getOrElse(AsyncResult.value(h.queries.shops), () => []).map((shop) => ({
								value: shop.slug,
								label: shop.name,
							})),
							onOpenChange: (open) => Message.Jump({ open, text: jump.text }),
							onInput: (text) => Message.Jump({ open: true, text }),
							onPick: (slug) => Message.Jumped({ slug }),
						}),
					),
					Ui.Table.view(h, h.queries.shops, {
						caption: "Every shop on the platform",
						empty: "No shops yet: open the first one below.",
						key: (shop) => shop.slug,
						columns: {
							name: {
								header: "Name",
								cell: (shop) => h.a.attr("href", shopHref(shop.slug)).children(shop.name),
							},
							slug: { header: "Address", cell: (shop) => h.code.children(shopHref(shop.slug)) },
						},
					}),
					Ui.card(h).children(
						Ui.cardHeader(h).children(
							Ui.cardTitle(h).children("Open a shop"),
							Ui.cardDescription(h).children(
								"It gets its own database, and a storefront at its address.",
							),
						),
						Ui.cardContent(h).children(
							Ui.form(h, ShopForm, {
								key: "shop",
								state: form,
								sending,
								error: alert || undefined,
								submit: "Open a shop",
								onChange: (field, value) => Message.Changed({ field, value: String(value) }),
								onBlur: (field) => Message.Left({ field }),
								onSubmit: Message.Submitted(),
								fields: {
									name: { label: "Name", placeholder: "Acme Goods" },
									slug: {
										label: "Address",
										placeholder: "acme",
										description: "Lowercase letters, digits and dashes.",
									},
								},
							}),
						),
					),
				),
			),
	});
