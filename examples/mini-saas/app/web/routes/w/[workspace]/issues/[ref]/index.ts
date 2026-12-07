// One issue at /w/:workspace/issues/:ref: its status, priority, assignee and due date,
// each saved as it changes; its comments; and its files, sent by a plain multipart form
// to files.ts beside this file, since RPC doesn't carry files.
import { DateTime, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Head, UiSchema } from "effect/ui";
import { Lang, Page } from "spacefn/ui";
import { Ui } from "spacefn/ui/kit";

import { frame, issueHref, workspaceHref } from "#lib/ui/frame.ts";
import { refusal } from "#lib/ui/refusal.ts";
import { ExpireToast, Toast, toast } from "#lib/ui/toast.ts";
import {
	AddComment,
	FindIssue,
	ListComments,
	StatusName,
	UpdateIssue,
} from "#modules/issues/api.ts";
import { CurrentUser, SignOut } from "#modules/users/api.ts";
import { Visit } from "#modules/users/visit.ts";
import { FindWorkspace, ListMembers, ListWorkspaces } from "#modules/workspaces/api.ts";

const t = Lang.load("issues");

const STATUSES = ["todo", "doing", "done"] as const;
const PRIORITIES = ["Low", "Normal", "High", "Urgent"] as const;
const NOBODY = "";

const Message = UiSchema.TaggedEnum({
	Shell: { shell: Ui.ShellState },
	ClickedSignOut: {},
	SignedOut: {},
	Changed: { field: Schema.Literals(["status", "priority", "assignee"]), value: Schema.String },
	PickedDue: { due: Schema.NullOr(Schema.DateTimeUtc) },
	ToggledDue: { open: Schema.Boolean },
	ShowedMonth: { month: Schema.DateTimeUtc },
	Commented: { body: Schema.String },
	Typed: { body: Schema.String },
	Done: { title: Schema.String },
	Refused: { message: Schema.String },
	Dismissed: { id: Schema.optional(Schema.String) },
});

/** Drops toast `id` once it has shown a while. */
const expire = (id: string) =>
	ExpireToast.make({ id }).pipe(Command.map(() => Message.Dismissed({ id })));

const saved = Command.match({
	onSuccess: () => Message.Done({ title: t("issues.saved") }),
	onFailure: (error: { readonly _tag: string; readonly message?: string }) =>
		Message.Refused({ message: refusal(error) }),
});

const today = () => DateTime.startOf(DateTime.nowUnsafe(), "day");
const day = (iso: string | null) =>
	iso === null ? null : Option.getOrNull(DateTime.make(`${iso}T00:00:00Z`));

// A Query param is run with its own segment alone, so the issue, which needs the
// workspace too, is one of the page's queries.
export default Page.params({ workspace: FindWorkspace, ref: Schema.String })
	.access("authenticated")
	.model(
		Schema.Struct({
			shell: Ui.ShellState,
			dueOpen: Schema.Boolean,
			month: Schema.DateTimeUtc,
			comment: Schema.String,
			toast: Schema.NullOr(Toast),
		}),
	)
	.message(Message)
	.queries({
		workspaces: { query: ListWorkspaces, args: () => ({}) },
		me: { query: CurrentUser, args: () => ({}) },
		issue: {
			query: FindIssue,
			args: ($) => ({ workspace: $.props.params.workspace.slug, ref: $.props.params.ref }),
		},
		comments: {
			query: ListComments,
			args: ($) => ({ workspace: $.props.params.workspace.slug, ref: $.props.params.ref }),
		},
		members: { query: ListMembers, args: ($) => ({ workspace: $.props.params.workspace.slug }) },
	})
	.make({
		init: () => ({
			shell: Ui.Shell.init,
			dueOpen: false,
			month: today(),
			comment: "",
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
			SignedOut: ($) => $.run(Visit.make({ to: "/login" })),
			Changed: ($, { field, value }) => {
				const target = { workspace: $.props.params.workspace.slug, ref: $.props.params.ref };
				const change =
					field === "status"
						? { status: Schema.is(StatusName)(value) ? value : undefined }
						: field === "priority"
							? { priority: Number(value) as 0 | 1 | 2 | 3 }
							: { assigneeId: value === NOBODY ? null : Number(value) };
				return $.run(UpdateIssue.make({ ...target, ...change }).pipe(saved));
			},
			PickedDue: ($, { due }) =>
				$.set({ ...$.model, dueOpen: false }).run(
					UpdateIssue.make({
						workspace: $.props.params.workspace.slug,
						ref: $.props.params.ref,
						dueOn: due === null ? null : DateTime.formatIsoDate(due),
					}).pipe(saved),
				),
			ToggledDue: ($, { open }) => $.set({ ...$.model, dueOpen: open }),
			ShowedMonth: ($, { month }) => $.set({ ...$.model, month }),
			Typed: ($, { body }) => $.set({ ...$.model, comment: body }),
			Commented: ($, { body }) =>
				$.set({ ...$.model, comment: "" }).run(
					AddComment.make({
						workspace: $.props.params.workspace.slug,
						ref: $.props.params.ref,
						body,
					}).pipe(saved),
				),
			Done: ($, { title }) => {
				const done = toast(title, "success");
				return $.set({ ...$.model, toast: done }).run(expire(done.id));
			},
			Refused: ($, { message }) => {
				const refused = toast(t("common.refused", { message }), "error");
				return $.set({ ...$.model, toast: refused }).run(expire(refused.id));
			},
			Dismissed: ($, { id }) =>
				id === undefined || $.model.toast?.id === id ? $.set({ ...$.model, toast: null }) : $.model,
		},
		subscriptions: ($) => [Ui.Shell.shortcut($.model.shell, (shell) => Message.Shell({ shell }))],
		head: ({ props }) => [Head.title(props.params.ref)],
		view: (h, { shell, dueOpen, month, comment, toast }) => {
			const { workspace, ref } = h.props.params;
			const members = Option.match(AsyncResult.value(h.queries.members), {
				onNone: () => [],
				onSome: (all) => all.members,
			});
			const comments = Option.getOrElse(AsyncResult.value(h.queries.comments), () => []);
			const body = Option.match(AsyncResult.value(h.queries.issue), {
				onNone: () =>
					AsyncResult.isFailure(h.queries.issue)
						? Ui.empty(h).children(Ui.emptyTitle(h).children(t("issues.detail.missing")))
						: Ui.skeleton(h),
				onSome: (issue) => {
					const facts = Ui.descriptionList(h, {
						items: [
							{
								term: t("issues.columns.status"),
								detail: Ui.select(h, {
									value: issue.status,
									options: STATUSES.map((status) => ({
										value: status,
										label: t(`issues.status.${status}`),
									})),
								})
									.attr("aria-label", t("issues.columns.status"))
									.on("change", ({ value }) => Message.Changed({ field: "status", value })),
							},
							{
								term: t("issues.columns.priority"),
								detail: Ui.select(h, {
									value: String(issue.priority),
									options: PRIORITIES.map((label, value) => ({ value: String(value), label })),
								})
									.attr("aria-label", t("issues.columns.priority"))
									.on("change", ({ value }) => Message.Changed({ field: "priority", value })),
							},
							{
								term: t("issues.columns.assignee"),
								detail: Ui.select(h, {
									value: issue.assigneeId === null ? NOBODY : String(issue.assigneeId),
									options: [
										{ value: NOBODY, label: t("issues.detail.nobody") },
										...members.map((member) => ({
											value: String(member.userId),
											label: member.name,
										})),
									],
								})
									.attr("aria-label", t("issues.columns.assignee"))
									.on("change", ({ value }) => Message.Changed({ field: "assignee", value })),
							},
							{
								term: t("issues.columns.due"),
								detail: Ui.datePicker(h, {
									key: "due",
									value: day(issue.dueOn),
									open: dueOpen,
									month,
									today: today(),
									label: t("issues.columns.due"),
									onPick: (due) => Message.PickedDue({ due }),
									onOpenChange: (open) => Message.ToggledDue({ open }),
									onMonth: (next) => Message.ShowedMonth({ month: next }),
								}),
							},
						],
					});
					const files = Ui.card(h).children(
						Ui.cardHeader(h).children(Ui.cardTitle(h).children(t("issues.detail.files"))),
						Ui.cardContent(h).children(
							h.div.class("stack").children(
								issue.attachments.length === 0
									? h.p.class("muted").children(t("issues.detail.noFiles"))
									: Ui.attachmentGroup(h).children(
											...issue.attachments.map((file) =>
												Ui.attachment(h, { name: file.name, size: file.size, href: file.href }),
											),
										),
								// A plain form: the browser sends the file as multipart, no script needed.
								h.form
									.class("stack")
									.attr("method", "post")
									.attr("enctype", "multipart/form-data")
									.attr("action", `${issueHref(workspace.slug, ref)}/files`)
									.children(
										Ui.dropzone(h, {
											name: "file",
											required: true,
											description: t("issues.detail.fileLimit"),
										}),
										Ui.button(h, { type: "submit", variant: "outline" }).children(
											t("issues.detail.upload"),
										),
									),
							),
						),
					);
					const thread = Ui.card(h).children(
						Ui.cardHeader(h).children(Ui.cardTitle(h).children(t("issues.detail.comments"))),
						Ui.cardContent(h).children(
							h.div.class("stack").children(
								comments.length === 0
									? h.p.class("muted").children(t("issues.detail.noComments"))
									: h.ol
											.class("comments")
											.children(
												...comments.map((each) =>
													h.li.children(
														h.div
															.class("comment-meta")
															.children(
																h.strong(each.author),
																Ui.relativeTime(h, { date: each.at }),
															),
														h.p(each.body),
													),
												),
											),
								Ui.composer(h, {
									name: "body",
									label: t("issues.detail.comment"),
									placeholder: t("issues.detail.comment"),
									value: comment,
									onInput: (text) => Message.Typed({ body: text }),
									onSend: (text) => Message.Commented({ body: text }),
								}),
							),
						),
					);
					return h.div
						.class("dashboard")
						.children(
							Ui.pageHeader(h, { title: `${issue.ref} · ${issue.title}` }),
							issue.body === "" ? null : h.p(issue.body),
							facts,
							h.div.class("columns").children(thread, files),
						);
				},
			});
			return frame(h, {
				workspaces: h.queries.workspaces,
				user: h.queries.me,
				workspace: workspace.slug,
				onSignOut: Message.ClickedSignOut(),
				current: workspaceHref(workspace.slug),
				breadcrumbs: [
					{ label: "Workspaces", href: "/" },
					{ label: workspace.name, href: workspaceHref(workspace.slug) },
					{ label: ref },
				],
				state: shell,
				onChange: (next) => Message.Shell({ shell: next }),
				toasts: toast ? [toast] : [],
				onDismiss: () => Message.Dismissed({}),
			}).children(body);
		},
	});
