// A workspace's issues at /w/:workspace: counts by status, a search over its issues a
// page at a time (?q=, ?status=, ?page= in the address), a form for a new issue, and on
// the pro plan the board, where dragging a card moves the issue to that status.
import { DateTime, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Head, UiSchema } from "effect/ui";
import { Lang, Page } from "spacefn/ui";
import { Ui } from "spacefn/ui/kit";

import { frame, issueHref, workspaceHref } from "#lib/ui/frame.ts";
import { refusal } from "#lib/ui/refusal.ts";
import { ExpireToast, Toast, toast } from "#lib/ui/toast.ts";
import {
	CreateIssue,
	CreateProject,
	IssueCounts,
	ListBoard,
	ListProjects,
	SearchIssues,
	StatusName,
	UpdateIssue,
	type IssueRow,
} from "#modules/issues/api.ts";
import { CurrentUser, SignOut } from "#modules/users/api.ts";
import { Visit } from "#modules/users/visit.ts";
import { FindWorkspace, ListWorkspaces } from "#modules/workspaces/api.ts";

const t = Lang.load("issues");

const STATUSES = ["todo", "doing", "done"] as const;
const PRIORITIES = ["Low", "Normal", "High", "Urgent"] as const;

const Draft = Schema.Struct({
	project: Schema.String,
	title: Schema.String,
	priority: Schema.String,
	due: Schema.NullOr(Schema.DateTimeUtc),
	dueOpen: Schema.Boolean,
	month: Schema.DateTimeUtc,
});

const Message = UiSchema.TaggedEnum({
	Shell: { shell: Ui.ShellState },
	ClickedSignOut: {},
	SignedOut: {},
	Tab: { value: Schema.String },
	Drafted: { field: Schema.Literals(["project", "title", "priority"]), value: Schema.String },
	PickedDue: { due: Schema.NullOr(Schema.DateTimeUtc) },
	ToggledDue: { open: Schema.Boolean },
	ShowedMonth: { month: Schema.DateTimeUtc },
	SubmittedIssue: {},
	Created: { ref: Schema.String },
	ProjectDrafted: { field: Schema.Literals(["key", "name"]), value: Schema.String },
	SubmittedProject: {},
	Moved: { ref: Schema.String, to: Schema.String },
	Done: { title: Schema.String },
	Refused: { message: Schema.String },
	Dismissed: { id: Schema.optional(Schema.String) },
});

/** Drops toast `id` once it has shown a while. */
const expire = (id: string) =>
	ExpireToast.make({ id }).pipe(Command.map(() => Message.Dismissed({ id })));

const refused = Command.match({
	onSuccess: () => Message.Done({ title: t("issues.saved") }),
	onFailure: (error: { readonly _tag: string; readonly message?: string }) =>
		Message.Refused({ message: refusal(error) }),
});

const statusOf = (value: string | undefined) => (Schema.is(StatusName)(value) ? value : undefined);

const today = () => DateTime.startOf(DateTime.nowUnsafe(), "day");

export default Page.params({ workspace: FindWorkspace })
	.access("authenticated")
	.search("q", "status", "page")
	.model(
		Schema.Struct({
			shell: Ui.ShellState,
			tab: Schema.String,
			draft: Draft,
			project: Schema.Struct({ key: Schema.String, name: Schema.String }),
			sending: Schema.Boolean,
			toast: Schema.NullOr(Toast),
		}),
	)
	.message(Message)
	.queries({
		workspaces: { query: ListWorkspaces, args: () => ({}) },
		me: { query: CurrentUser, args: () => ({}) },
		counts: { query: IssueCounts, args: ($) => ({ workspace: $.props.params.workspace.slug }) },
		projects: { query: ListProjects, args: ($) => ({ workspace: $.props.params.workspace.slug }) },
		issues: {
			query: SearchIssues,
			args: ($) => ({
				workspace: $.props.params.workspace.slug,
				q: $.props.search.q,
				status: statusOf($.props.search.status),
				page: Math.max(1, Number($.props.search.page ?? 1) || 1),
			}),
		},
		board: {
			query: ListBoard,
			// No args, no query: a free workspace doesn't ask for the board.
			args: ($) =>
				$.props.params.workspace.plan === "pro"
					? { workspace: $.props.params.workspace.slug }
					: undefined,
		},
	})
	.make({
		init: () => ({
			shell: Ui.Shell.init,
			tab: "list",
			draft: {
				project: "",
				title: "",
				priority: "1",
				due: null,
				dueOpen: false,
				month: today(),
			},
			project: { key: "", name: "" },
			sending: false,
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
			Tab: ($, { value }) => $.set({ ...$.model, tab: value }),
			Drafted: ($, { field, value }) =>
				$.set({ ...$.model, draft: { ...$.model.draft, [field]: value } }),
			PickedDue: ($, { due }) =>
				$.set({ ...$.model, draft: { ...$.model.draft, due, dueOpen: false } }),
			ToggledDue: ($, { open }) =>
				$.set({ ...$.model, draft: { ...$.model.draft, dueOpen: open } }),
			ShowedMonth: ($, { month }) => $.set({ ...$.model, draft: { ...$.model.draft, month } }),
			SubmittedIssue: ($) => {
				const { draft } = $.model;
				const projects = Option.getOrElse(AsyncResult.value($.queries.projects), () => []);
				const project = draft.project || projects[0]?.key;
				if (!project || draft.title.trim() === "" || $.model.sending) {
					const missing = toast(t("issues.new.missing"), "error");
					return $.set({ ...$.model, toast: missing }).run(expire(missing.id));
				}
				return $.set({ ...$.model, sending: true }).run(
					CreateIssue.make({
						workspace: $.props.params.workspace.slug,
						project,
						title: draft.title.trim(),
						body: "",
						priority: Number(draft.priority) as 0 | 1 | 2 | 3,
						dueOn: draft.due === null ? null : DateTime.formatIsoDate(draft.due),
					}).pipe(
						Command.match({
							onSuccess: ({ ref }) => Message.Created({ ref }),
							onFailure: (error) => Message.Refused({ message: refusal(error) }),
						}),
					),
				);
			},
			Created: ($, { ref }) => {
				const created = toast(t("issues.new.created", { ref }), "success");
				return $.set({
					...$.model,
					sending: false,
					draft: { ...$.model.draft, title: "", due: null },
					toast: created,
				}).run(expire(created.id));
			},
			ProjectDrafted: ($, { field, value }) =>
				$.set({
					...$.model,
					project: { ...$.model.project, [field]: field === "key" ? value.toUpperCase() : value },
				}),
			SubmittedProject: ($) =>
				$.set({ ...$.model, project: { key: "", name: "" } }).run(
					CreateProject.make({
						workspace: $.props.params.workspace.slug,
						key: $.model.project.key,
						name: $.model.project.name,
					}).pipe(refused),
				),
			Moved: ($, { ref, to }) =>
				$.run(
					UpdateIssue.make({
						workspace: $.props.params.workspace.slug,
						ref,
						status: statusOf(to),
					}).pipe(refused),
				),
			Done: ($, { title }) => {
				const done = toast(title, "success");
				return $.set({ ...$.model, toast: done }).run(expire(done.id));
			},
			Refused: ($, { message }) => {
				const refusedToast = toast(t("common.refused", { message }), "error");
				return $.set({ ...$.model, sending: false, toast: refusedToast }).run(
					expire(refusedToast.id),
				);
			},
			Dismissed: ($, { id }) =>
				id === undefined || $.model.toast?.id === id ? $.set({ ...$.model, toast: null }) : $.model,
		},
		subscriptions: ($) => [Ui.Shell.shortcut($.model.shell, (shell) => Message.Shell({ shell }))],
		head: ({ props }) => [Head.title(props.params.workspace.name)],
		view: (h, { shell, tab, draft, project, sending, toast }) => {
			const workspace = h.props.params.workspace;
			const search = h.props.search;
			const counts = AsyncResult.value(h.queries.counts);
			const projects = Option.getOrElse(AsyncResult.value(h.queries.projects), () => []);
			const found = AsyncResult.value(h.queries.issues);
			const page = Math.max(1, Number(search.page ?? 1) || 1);
			const pages = Option.match(found, {
				onNone: () => 1,
				onSome: ({ total, pageSize }) => Math.max(1, Math.ceil(total / pageSize)),
			});
			const href = (next: number) => {
				const params = new URLSearchParams();
				if (search.q) params.set("q", search.q);
				if (search.status) params.set("status", search.status);
				params.set("page", String(next));
				return `${workspaceHref(workspace.slug)}?${params}`;
			};
			const stat = (status: (typeof STATUSES)[number]) =>
				Ui.stat(h, {
					label: t(`issues.status.${status}`),
					value: Option.match(counts, {
						onNone: () => "…",
						onSome: (all) => String(all[status]),
					}),
				});
			const issueTable = (rows: AsyncResult.AsyncResult<ReadonlyArray<IssueRow>, unknown>) =>
				Ui.table(h, rows, {
					caption: t("issues.title"),
					empty: t("issues.empty"),
					key: (issue) => issue.ref,
					columns: {
						ref: {
							header: t("issues.columns.ref"),
							cell: (issue) =>
								h.a.attr("href", issueHref(workspace.slug, issue.ref)).children(issue.ref),
						},
						title: t("issues.columns.title"),
						status: {
							header: t("issues.columns.status"),
							cell: (issue) =>
								Ui.badge(h, {
									variant: issue.status === "done" ? "secondary" : "outline",
								}).children(t(`issues.status.${issue.status}`)),
						},
						priority: {
							header: t("issues.columns.priority"),
							cell: (issue) => PRIORITIES[issue.priority] ?? "",
						},
						assignee: {
							header: t("issues.columns.assignee"),
							cell: (issue) => issue.assignee ?? "—",
						},
						dueOn: { header: t("issues.columns.due"), cell: (issue) => issue.dueOn ?? "—" },
					},
				});
			const list = h.div.class("stack").children(
				h.form
					.class("toolbar")
					.attr("method", "get")
					.attr("action", workspaceHref(workspace.slug))
					.children(
						Ui.input(h, { name: "q", type: "search" })
							.attr("placeholder", t("issues.search"))
							.attr("aria-label", t("issues.search"))
							.value(search.q ?? ""),
						Ui.select(h, {
							name: "status",
							value: search.status ?? "",
							options: [
								{ value: "", label: t("issues.anyStatus") },
								...STATUSES.map((status) => ({
									value: status,
									label: t(`issues.status.${status}`),
								})),
							],
						}),
						Ui.button(h, { type: "submit", variant: "outline" }).children(t("issues.find")),
					),
				issueTable(AsyncResult.map(h.queries.issues, (result) => result.issues)),
				pages > 1 ? Ui.pagination(h, { page, pages, href }) : null,
			);
			const board =
				workspace.plan === "pro"
					? Ui.kanban(h, {
							label: t("issues.board"),
							columns: STATUSES.map((status) => ({
								id: status,
								title: t(`issues.status.${status}`),
								cards: Option.getOrElse(AsyncResult.value(h.queries.board), () => [])
									.filter((issue) => issue.status === status)
									.map((issue) => ({
										id: issue.ref,
										label: `${issue.ref} ${issue.title}`,
										content: `${issue.ref} · ${issue.title}`,
									})),
							})),
							onMove: ({ id, to }) => Message.Moved({ ref: id, to }),
						})
					: Ui.alert(h).children(
							Ui.alertTitle(h).children(t("issues.proOnly")),
							Ui.alertDescription(h).children(
								h.a.attr("href", `/w/${workspace.slug}/settings`).children(t("issues.upgrade")),
							),
						);
			const dueId = h.id("due");
			const newIssue = Ui.card(h).children(
				Ui.cardHeader(h).children(Ui.cardTitle(h).children(t("issues.new.title"))),
				Ui.cardContent(h).children(
					projects.length === 0
						? Ui.empty(h).children(Ui.emptyTitle(h).children(t("issues.noProjects")))
						: h.form
								.class("ui-form")
								.attr("novalidate", "")
								.on("submit", Message.SubmittedIssue())
								.children(
									Ui.field(h).children(
										Ui.fieldLabel(h).children(t("issues.new.project")),
										Ui.select(h, {
											value: draft.project || projects[0]!.key,
											options: projects.map((each) => ({
												value: each.key,
												label: `${each.key} · ${each.name}`,
											})),
										}).on("change", ({ value }) => Message.Drafted({ field: "project", value })),
									),
									Ui.field(h).children(
										Ui.fieldLabel(h, { for: h.id("title") }).children(t("issues.new.issueTitle")),
										Ui.input(h, { id: h.id("title"), name: "title" })
											.value(draft.title)
											.on("input", ({ value }) => Message.Drafted({ field: "title", value })),
									),
									Ui.field(h).children(
										Ui.fieldLabel(h).children(t("issues.columns.priority")),
										Ui.select(h, {
											value: draft.priority,
											options: PRIORITIES.map((label, value) => ({ value: String(value), label })),
										}).on("change", ({ value }) => Message.Drafted({ field: "priority", value })),
									),
									Ui.field(h).children(
										Ui.fieldLabel(h, { for: dueId }).children(t("issues.columns.due")),
										Ui.datePicker(h, {
											key: "due",
											value: draft.due,
											open: draft.dueOpen,
											month: draft.month,
											today: today(),
											label: t("issues.columns.due"),
											onPick: (due) => Message.PickedDue({ due }),
											onOpenChange: (open) => Message.ToggledDue({ open }),
											onMonth: (month) => Message.ShowedMonth({ month }),
										}),
									),
									Ui.button(h, { type: "submit" })
										.attr("disabled", sending ? "" : undefined)
										.children(t("issues.new.submit")),
								),
				),
			);
			const manager = workspace.role !== "member";
			const newProject = manager
				? Ui.card(h).children(
						Ui.cardHeader(h).children(
							Ui.cardTitle(h).children(t("issues.project.title")),
							Ui.cardDescription(h).children(t("issues.project.description")),
						),
						Ui.cardContent(h).children(
							h.form
								.class("ui-form")
								.on("submit", Message.SubmittedProject())
								.children(
									Ui.input(h, { name: "key" })
										.attr("aria-label", t("issues.project.key"))
										.attr("placeholder", "WEB")
										.value(project.key)
										.on("input", ({ value }) => Message.ProjectDrafted({ field: "key", value })),
									Ui.input(h, { name: "name" })
										.attr("aria-label", t("issues.project.name"))
										.attr("placeholder", "Website")
										.value(project.name)
										.on("input", ({ value }) => Message.ProjectDrafted({ field: "name", value })),
									Ui.button(h, { type: "submit", variant: "outline" }).children(
										t("issues.project.submit"),
									),
								),
						),
					)
				: null;
			return frame(h, {
				workspaces: h.queries.workspaces,
				user: h.queries.me,
				workspace: workspace.slug,
				onSignOut: Message.ClickedSignOut(),
				current: workspaceHref(workspace.slug),
				breadcrumbs: [{ label: "Workspaces", href: "/" }, { label: workspace.name }],
				state: shell,
				onChange: (next) => Message.Shell({ shell: next }),
				toasts: toast ? [toast] : [],
				onDismiss: () => Message.Dismissed({}),
			}).children(
				h.div.class("dashboard").children(
					Ui.pageHeader(h, {
						title: workspace.name,
						description: t("issues.plan", { plan: workspace.plan }),
					}),
					Ui.statGroup(h).children(...STATUSES.map(stat)),
					Ui.tabs(h, {
						key: "view",
						value: tab,
						tabs: [
							{ value: "list", label: t("issues.list"), panel: list },
							{ value: "board", label: t("issues.board"), panel: board },
						],
						onSelect: (value) => Message.Tab({ value }),
					}),
					h.div.class("columns").children(newIssue, newProject),
				),
			);
		},
	});
