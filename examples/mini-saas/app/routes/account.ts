// The account page at /account: two-factor sign-in with an authenticator app, and the
// API tokens /api/v1 takes. A new secret, the recovery codes and a new token are each
// shown once, from the Command that made them, and never loaded again.
import { Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Head, UiSchema } from "effect/ui";
import { Page } from "spacefn/ui";
import { Ui } from "spacefn/ui/kit";

import { frame } from "#lib/ui/frame.ts";
import { refusal } from "#lib/ui/refusal.ts";
import { Toast, toast } from "#lib/ui/toast.ts";
import {
	Ability,
	ConfirmTwoFactor,
	CreateToken,
	DisableTwoFactor,
	ListTokens,
	RevokeToken,
	StartTwoFactor,
	TwoFactorStatus,
} from "#modules/account/api.ts";
import { CurrentUser, SignOut } from "#modules/users/api.ts";
import { Visit } from "#modules/users/visit.ts";
import { ListWorkspaces } from "#modules/workspaces/api.ts";

const Secret = Schema.Struct({ secret: Schema.String, uri: Schema.String });

const Message = UiSchema.TaggedEnum({
	Shell: { shell: Ui.Shell.state },
	ClickedSignOut: {},
	SignedOut: {},
	Started: {},
	GotSecret: { secret: Secret },
	TypedCode: { code: Schema.String },
	Confirmed: {},
	GotCodes: { codes: Schema.Array(Schema.String) },
	TypedOffCode: { code: Schema.String },
	TurnedOff: {},
	NamedToken: { name: Schema.String },
	PickedAbilities: { abilities: Schema.Array(Schema.String) },
	Created: {},
	GotToken: { token: Schema.String },
	Revoked: { id: Schema.String },
	Done: { title: Schema.String },
	Refused: { message: Schema.String },
	Dismissed: { id: Schema.optional(Schema.String) },
});

const refused = (error: { readonly _tag: string; readonly message?: string }) =>
	Message.Refused({ message: refusal(error) });

const ABILITIES = [
	{ value: "issues:read", label: "Read issues" },
	{ value: "issues:write", label: "Create and change issues" },
];

export default Page.access("authenticated")
	.model(
		Schema.Struct({
			shell: Ui.Shell.state,
			toast: Schema.NullOr(Toast),
			setup: Schema.NullOr(Secret),
			code: Schema.String,
			codes: Schema.Array(Schema.String),
			offCode: Schema.String,
			tokenName: Schema.String,
			abilities: Schema.Array(Schema.String),
			token: Schema.NullOr(Schema.String),
		}),
	)
	.message(Message)
	.queries({
		workspaces: { query: ListWorkspaces, args: () => ({}) },
		me: { query: CurrentUser, args: () => ({}) },
		twoFactor: { query: TwoFactorStatus, args: () => ({}) },
		tokens: { query: ListTokens, args: () => ({}) },
	})
	.make({
		init: () => ({
			shell: Ui.Shell.init,
			toast: null,
			setup: null,
			code: "",
			codes: [],
			offCode: "",
			tokenName: "",
			abilities: ["issues:read"],
			token: null,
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
			SignedOut: ($) => $.run(Visit.make({ to: "/login" })),
			Started: ($) =>
				$.run(
					StartTwoFactor.make().pipe(
						Command.match({
							onSuccess: (secret) => Message.GotSecret({ secret }),
							onFailure: refused,
						}),
					),
				),
			GotSecret: ($, { secret }) => $.set({ ...$.model, setup: secret, code: "", codes: [] }),
			TypedCode: ($, { code }) => $.set({ ...$.model, code }),
			Confirmed: ($) =>
				$.run(
					ConfirmTwoFactor.make({ code: $.model.code }).pipe(
						Command.match({
							onSuccess: ({ recoveryCodes }) => Message.GotCodes({ codes: recoveryCodes }),
							onFailure: refused,
						}),
					),
				),
			GotCodes: ($, { codes }) => $.set({ ...$.model, setup: null, code: "", codes }),
			TypedOffCode: ($, { code }) => $.set({ ...$.model, offCode: code }),
			TurnedOff: ($) =>
				$.set({ ...$.model, offCode: "" }).run(
					DisableTwoFactor.make({ code: $.model.offCode }).pipe(
						Command.match({
							onSuccess: () => Message.Done({ title: "Two-factor sign-in is off" }),
							onFailure: refused,
						}),
					),
				),
			NamedToken: ($, { name }) => $.set({ ...$.model, tokenName: name }),
			PickedAbilities: ($, { abilities }) => $.set({ ...$.model, abilities }),
			Created: ($) =>
				$.run(
					CreateToken.make({
						name: $.model.tokenName.trim(),
						abilities: $.model.abilities.filter(Schema.is(Ability)),
					}).pipe(
						Command.match({
							onSuccess: ({ token }) => Message.GotToken({ token }),
							onFailure: (error) =>
								error._tag === "FieldErrors"
									? Message.Refused({ message: "Name the token." })
									: refused(error),
						}),
					),
				),
			GotToken: ($, { token }) => $.set({ ...$.model, token, tokenName: "" }),
			Revoked: ($, { id }) =>
				$.run(
					RevokeToken.make({ id }).pipe(
						Command.match({
							onSuccess: () => Message.Done({ title: "Revoked" }),
							onFailure: refused,
						}),
					),
				),
			Done: ($, { title }) => {
				const next = toast(title, "success");
				return $.set({ ...$.model, toast: next });
			},
			Refused: ($, { message }) => {
				const next = toast(message, "error");
				return $.set({ ...$.model, toast: next });
			},
			Dismissed: ($, { id }) =>
				id === undefined || $.model.toast?.id === id ? $.set({ ...$.model, toast: null }) : $.model,
		},
		subscriptions: ($) => [
			Ui.Shell.shortcut($.model.shell, (shell) => Message.Shell({ shell })),
			...Ui.Shell.expire($.model.toast ? [$.model.toast] : [], (id) => Message.Dismissed({ id })),
		],
		head: () => [Head.title("Account and security")],
		view: (h, model) => {
			const status = AsyncResult.value(h.queries.twoFactor);
			const on = Option.exists(status, (s) => s.on);
			const twoFactor = Ui.card(h).children(
				Ui.cardHeader(h).children(
					Ui.cardTitle(h).children("Two-factor sign-in"),
					Ui.cardDescription(h).children(
						on
							? `On. ${Option.match(status, { onNone: () => 0, onSome: (s) => s.recoveryCodes })} recovery codes left.`
							: "Off. Turn it on to ask for a code from an authenticator app when you sign in.",
					),
				),
				Ui.cardContent(h)
					.class("stack")
					.children(
						model.codes.length > 0
							? h.div.class("stack").children(
									Ui.alert(h).children(
										Ui.alertTitle(h).children("Keep these recovery codes somewhere safe"),
										Ui.alertDescription(h).children(
											"Each one signs you in once without the app. They aren't shown again.",
										),
									),
									h.pre.class("codes").children(model.codes.join("\n")),
									Ui.copyButton(h, {
										value: model.codes.join("\n"),
										size: "sm",
										variant: "outline",
									}).children("Copy codes"),
								)
							: null,
						model.setup !== null
							? h.form
									.class("stack")
									.on("submit", Message.Confirmed())
									.children(
										h.p.children(
											"Scan the code with your authenticator app, or type in the secret:",
										),
										Ui.qrCode(h, { value: model.setup.uri, label: "Two-factor setup code" }),
										h.div
											.class("toolbar")
											.children(
												h.code.children(model.setup.secret),
												Ui.copyButton(h, { value: model.setup.secret, label: "Copy the secret" }),
											),
										h.a.attr("href", model.setup.uri).children("Open in an authenticator app"),
										Ui.otp(h, {
											label: "Code from the app",
											value: model.code,
											onInput: (code) => Message.TypedCode({ code }),
										}),
										Ui.button(h, { type: "submit" }).children("Turn on"),
									)
							: on
								? h.form
										.class("stack")
										.on("submit", Message.TurnedOff())
										.children(
											Ui.input(h, { name: "code" })
												.attr("aria-label", "A code from the app, or a recovery code")
												.attr("placeholder", "A code from the app, or a recovery code")
												.attr("autocomplete", "one-time-code")
												.value(model.offCode)
												.on("input", ({ value }) => Message.TypedOffCode({ code: value })),
											Ui.button(h, { type: "submit", variant: "outline" }).children("Turn off"),
										)
								: Ui.button(h, {}).on("click", Message.Started()).children("Set up"),
					),
			);
			const tokens = Ui.card(h).children(
				Ui.cardHeader(h).children(
					Ui.cardTitle(h).children("API tokens"),
					Ui.cardDescription(h).children(
						"Send one as Authorization: Bearer <token> to /api/v1. Each can only do what it was given.",
					),
				),
				Ui.cardContent(h)
					.class("stack")
					.children(
						model.token === null
							? null
							: Ui.alert(h).children(
									Ui.alertTitle(h).children("Your new token. Copy it now: it isn't shown again."),
									Ui.alertDescription(h).children(
										h.div
											.class("toolbar")
											.children(
												h.code.class("token").children(model.token),
												Ui.copyButton(h, { value: model.token, label: "Copy the token" }),
											),
									),
								),
						Ui.Table.view(h, h.queries.tokens, {
							empty: "No tokens yet.",
							rowActions: (token) => [
								{
									label: "Revoke",
									variant: "destructive",
									icon: "trash",
									onSelect: Message.Revoked({ id: token.id }),
								},
							],
							key: (token) => token.id,
							columns: {
								name: "Name",
								abilities: {
									header: "Can",
									cell: (token) =>
										token.abilities.length === 0 ? "Nothing" : token.abilities.join(", "),
								},
								lastUsedAt: {
									header: "Last used",
									cell: (token) =>
										token.lastUsedAt === null
											? "Never"
											: Ui.relativeTime(h, { date: new Date(token.lastUsedAt) }),
								},
							},
						}),
						h.form
							.class("stack")
							.on("submit", Message.Created())
							.children(
								Ui.input(h, { name: "name" })
									.attr("aria-label", "Token name")
									.attr("placeholder", "CI, or a script's name")
									.value(model.tokenName)
									.on("input", ({ value }) => Message.NamedToken({ name: value })),
								Ui.checkboxGroup(h, {
									name: "abilities",
									label: "It can",
									options: ABILITIES,
									value: model.abilities,
									onChange: (abilities) => Message.PickedAbilities({ abilities }),
								}),
								Ui.button(h, { type: "submit" }).children("Create token"),
							),
					),
			);
			return frame(h, {
				workspaces: h.queries.workspaces,
				user: h.queries.me,
				onSignOut: Message.ClickedSignOut(),
				current: "/account",
				breadcrumbs: [{ label: "Account and security" }],
				state: model.shell,
				onChange: (next) => Message.Shell({ shell: next }),
				toasts: model.toast ? [model.toast] : [],
				onDismiss: () => Message.Dismissed({}),
			}).children(
				h.div
					.class("dashboard")
					.children(
						Ui.pageHeader(h, { title: "Account and security" }),
						h.div.class("columns").children(twoFactor, tokens),
					),
			);
		},
	});
