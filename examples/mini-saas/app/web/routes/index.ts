// The home page at /: the user's workspaces, and opening a new one. Opening one runs
// CreateWorkspace on the server, then goes to the new workspace's issues.
import { Option, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Form, Lang, Page } from "spacefn/ui";
import { Ui } from "spacefn/ui/kit";

import { frame, workspaceHref } from "#lib/ui/frame.ts";
import { CurrentUser, SignOut } from "#modules/users/api.ts";
import { Visit } from "#modules/users/visit.ts";
import { CreateWorkspace, ListWorkspaces } from "#modules/workspaces/api.ts";

const t = Lang.load("workspaces");

const WorkspaceForm = Form.of(CreateWorkspace, {
	required: { name: "Give the workspace a name", slug: "Give the workspace an address" },
});

const Field = Schema.Literals(["slug", "name"]);

const Message = UiSchema.TaggedEnum({
	Shell: { shell: Ui.ShellState },
	ClickedSignOut: {},
	SignedOut: {},
	Changed: { field: Field, value: Schema.String },
	Left: { field: Field },
	Submitted: {},
	Opened: { slug: Schema.String },
	Refused: { message: Schema.String },
});

export default Page.access("authenticated")
	.model(
		Schema.Struct({
			shell: Ui.ShellState,
			form: WorkspaceForm.State,
			sending: Schema.Boolean,
			alert: Schema.String,
		}),
	)
	.message(Message)
	.queries({
		workspaces: { query: ListWorkspaces, args: () => ({}) },
		me: { query: CurrentUser, args: () => ({}) },
	})
	.make({
		init: () => ({
			shell: Ui.Shell.init,
			form: WorkspaceForm.init({ slug: "", name: "" }),
			sending: false,
			alert: "",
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
			Changed: ($, { field, value }) => $.evolve({ form: WorkspaceForm.change(field, value) }),
			Left: ($, { field }) => $.evolve({ form: WorkspaceForm.blur(field) }),
			Submitted: ($) => {
				const form = WorkspaceForm.submit($.model.form);
				return Option.match(WorkspaceForm.check(form).value, {
					onNone: () => $.set({ ...$.model, form }),
					onSome: (payload) =>
						$.model.sending
							? $.model
							: $.set({ ...$.model, form, sending: true, alert: "" }).run(
									CreateWorkspace.make(payload).pipe(
										Command.match({
											onSuccess: () => Message.Opened({ slug: payload.slug }),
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
			Opened: ($, { slug }) => $.run(Visit.make({ to: workspaceHref(slug) })),
			Refused: ($, { message }) => $.set({ ...$.model, sending: false, alert: message }),
		},
		subscriptions: ($) => [Ui.Shell.shortcut($.model.shell, (shell) => Message.Shell({ shell }))],
		view: (h, { shell, form, sending, alert }) =>
			frame(h, {
				workspaces: h.queries.workspaces,
				user: h.queries.me,
				onSignOut: Message.ClickedSignOut(),
				current: "/",
				state: shell,
				onChange: (next) => Message.Shell({ shell: next }),
			}).children(
				h.div.class("dashboard").children(
					Ui.pageHeader(h, { title: t("workspaces.title") }),
					Ui.table(h, h.queries.workspaces, {
						caption: t("workspaces.title"),
						empty: t("workspaces.empty"),
						key: (workspace) => workspace.slug,
						columns: {
							name: {
								header: t("workspaces.columns.name"),
								cell: (workspace) =>
									h.a.attr("href", workspaceHref(workspace.slug)).children(workspace.name),
							},
							plan: {
								header: t("workspaces.columns.plan"),
								cell: (workspace) =>
									Ui.badge(h, {
										variant: workspace.plan === "pro" ? "default" : "secondary",
									}).children(workspace.plan),
							},
							role: t("workspaces.columns.role"),
						},
					}),
					Ui.card(h).children(
						Ui.cardHeader(h).children(
							Ui.cardTitle(h).children(t("workspaces.open.title")),
							Ui.cardDescription(h).children(t("workspaces.open.description")),
						),
						Ui.cardContent(h).children(
							Ui.form(h, WorkspaceForm, {
								key: "workspace",
								state: form,
								sending,
								error: alert || undefined,
								submit: t("workspaces.open.submit"),
								onChange: (field, value) => Message.Changed({ field, value: String(value) }),
								onBlur: (field) => Message.Left({ field }),
								onSubmit: Message.Submitted(),
								fields: {
									name: { label: t("workspaces.open.name"), placeholder: "Acme" },
									slug: {
										label: t("workspaces.open.slug"),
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
