// A workspace's settings at /w/:workspace/settings: its members and pending invites,
// a form to invite by email, and the plan. Owners and admins invite and remove; only
// the owner changes the plan, the billing stub that mails a receipt.
import { Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Head, UiSchema } from "effect/ui";
import { Lang, Page } from "spacefn/ui";
import { Ui } from "spacefn/ui/kit";

import { frame, workspaceHref } from "#lib/ui/frame.ts";
import { refusal } from "#lib/ui/refusal.ts";
import { ExpireToast, Toast, toast } from "#lib/ui/toast.ts";
import { CurrentUser, SignOut } from "#modules/users/api.ts";
import { Visit } from "#modules/users/visit.ts";
import {
	ChangePlan,
	FindWorkspace,
	InviteMember,
	ListMembers,
	ListWorkspaces,
	type MemberView,
	RemoveMember,
} from "#modules/workspaces/api.ts";

const t = Lang.load("workspaces");

const Role = Schema.Literals(["admin", "member"]);
const REMOVE = "remove-member";

const Message = UiSchema.TaggedEnum({
	Shell: { shell: Ui.ShellState },
	ClickedSignOut: {},
	SignedOut: {},
	Typed: { email: Schema.String },
	PickedRole: { role: Schema.String },
	Invited: {},
	AskedRemove: { userId: Schema.Number },
	ConfirmedRemove: {},
	MovedTo: { plan: Schema.Literals(["free", "pro"]) },
	Done: { title: Schema.String },
	Refused: { message: Schema.String },
	Dismissed: { id: Schema.optional(Schema.String) },
});

const expire = (id: string) =>
	ExpireToast.make({ id }).pipe(Command.map(() => Message.Dismissed({ id })));

const done = (title: string) =>
	Command.match({
		onSuccess: () => Message.Done({ title }),
		onFailure: (error: { readonly _tag: string; readonly message?: string }) =>
			Message.Refused({ message: refusal(error) }),
	});

export default Page.params({ workspace: FindWorkspace })
	.access("authenticated")
	.model(
		Schema.Struct({
			shell: Ui.ShellState,
			email: Schema.String,
			role: Role,
			removing: Schema.NullOr(Schema.Number),
			toast: Schema.NullOr(Toast),
		}),
	)
	.message(Message)
	.queries({
		workspaces: { query: ListWorkspaces, args: () => ({}) },
		me: { query: CurrentUser, args: () => ({}) },
		members: { query: ListMembers, args: ($) => ({ workspace: $.props.params.workspace.slug }) },
	})
	.make({
		init: () => ({ shell: Ui.Shell.init, email: "", role: "member", removing: null, toast: null }),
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
			Typed: ($, { email }) => $.set({ ...$.model, email }),
			PickedRole: ($, { role }) =>
				$.set({ ...$.model, role: Schema.is(Role)(role) ? role : "member" }),
			Invited: ($) =>
				$.set({ ...$.model, email: "" }).run(
					InviteMember.make({
						workspace: $.props.params.workspace.slug,
						email: $.model.email.trim(),
						role: $.model.role,
					}).pipe(done(t("workspaces.settings.invited", { email: $.model.email.trim() }))),
				),
			AskedRemove: ($, { userId }) => $.set({ ...$.model, removing: userId }),
			ConfirmedRemove: ($) =>
				$.model.removing === null
					? $.model
					: $.set({ ...$.model, removing: null }).run(
							RemoveMember.make({
								workspace: $.props.params.workspace.slug,
								userId: $.model.removing,
							}).pipe(done(t("workspaces.settings.removed"))),
						),
			MovedTo: ($, { plan }) =>
				$.run(
					ChangePlan.make({ workspace: $.props.params.workspace.slug, plan }).pipe(
						done(t("workspaces.settings.moved", { plan })),
					),
				),
			Done: ($, { title }) => {
				const next = toast(title, "success");
				return $.set({ ...$.model, toast: next }).run(expire(next.id));
			},
			Refused: ($, { message }) => {
				const next = toast(message, "error");
				return $.set({ ...$.model, toast: next }).run(expire(next.id));
			},
			Dismissed: ($, { id }) =>
				id === undefined || $.model.toast?.id === id ? $.set({ ...$.model, toast: null }) : $.model,
		},
		subscriptions: ($) => [Ui.Shell.shortcut($.model.shell, (shell) => Message.Shell({ shell }))],
		head: ({ props }) => [
			Head.title(t("workspaces.settings.title", { name: props.params.workspace.name })),
		],
		view: (h, { shell, email, role, removing, toast }) => {
			const workspace = h.props.params.workspace;
			const manager = workspace.role !== "member";
			const roster = AsyncResult.map(h.queries.members, (all) => all.members);
			const invites = Option.match(AsyncResult.value(h.queries.members), {
				onNone: () => [],
				onSome: (all) => all.invites,
			});
			const leaving = Option.getOrElse(
				AsyncResult.value(roster),
				(): ReadonlyArray<MemberView> => [],
			).find((member) => member.userId === removing);
			const members = Ui.card(h).children(
				Ui.cardHeader(h).children(Ui.cardTitle(h).children(t("workspaces.settings.members"))),
				Ui.cardContent(h).children(
					Ui.table(h, roster, {
						empty: "",
						key: (member) => String(member.userId),
						columns: {
							name: t("workspaces.columns.name"),
							email: t("workspaces.settings.email"),
							role: {
								header: t("workspaces.settings.role"),
								cell: (member) =>
									h.span.class("toolbar").children(
										Ui.badge(h, {
											variant: member.role === "owner" ? "secondary" : "outline",
										}).children(t(`workspaces.roles.${member.role}`)),
										// The owner stays; owners and admins remove the rest.
										manager && member.role !== "owner"
											? Ui.button(h, { variant: "ghost", size: "sm" })
													.attrs(Ui.openDialog(REMOVE))
													.attr(
														"aria-label",
														t("workspaces.settings.remove", { name: member.name }),
													)
													.on("click", Message.AskedRemove({ userId: member.userId }))
													.children(Ui.icon(h, "trash"))
											: null,
									),
							},
						},
					}),
					invites.length === 0
						? null
						: h.div
								.class("stack")
								.children(
									h.h3.children(t("workspaces.settings.pending")),
									h.ul.children(
										...invites.map((invite) =>
											h.li.children(`${invite.email} · ${t(`workspaces.roles.${invite.role}`)}`),
										),
									),
								),
				),
			);
			const invite = manager
				? Ui.card(h).children(
						Ui.cardHeader(h).children(
							Ui.cardTitle(h).children(t("workspaces.settings.invite")),
							Ui.cardDescription(h).children(t("workspaces.settings.inviteHelp")),
						),
						Ui.cardContent(h).children(
							h.form
								.class("ui-form")
								.on("submit", Message.Invited())
								.children(
									Ui.input(h, { name: "email", type: "email" })
										.attr("aria-label", t("workspaces.settings.email"))
										.attr("placeholder", "grace@example.com")
										.value(email)
										.on("input", ({ value }) => Message.Typed({ email: value })),
									Ui.select(h, {
										value: role,
										options: [
											{ value: "member", label: t("workspaces.roles.member") },
											{ value: "admin", label: t("workspaces.roles.admin") },
										],
									})
										.attr("aria-label", t("workspaces.settings.role"))
										.on("change", ({ value }) => Message.PickedRole({ role: value })),
									Ui.button(h, { type: "submit" }).children(t("workspaces.settings.send")),
								),
						),
					)
				: null;
			const plan = Ui.card(h).children(
				Ui.cardHeader(h).children(
					Ui.cardTitle(h).children(t("workspaces.settings.plan")),
					Ui.cardDescription(h).children(t(`workspaces.plans.${workspace.plan}`)),
				),
				Ui.cardContent(h).children(
					workspace.role !== "owner"
						? h.p.class("muted").children(t("workspaces.settings.ownerOnly"))
						: workspace.plan === "free"
							? Ui.button(h, {})
									.on("click", Message.MovedTo({ plan: "pro" }))
									.children(t("workspaces.settings.toPro"))
							: Ui.button(h, { variant: "outline" })
									.on("click", Message.MovedTo({ plan: "free" }))
									.children(t("workspaces.settings.toFree")),
				),
			);
			const confirm = Ui.alertDialog(h, {
				id: REMOVE,
				title: t("workspaces.settings.confirmTitle"),
				description: t("workspaces.settings.confirm", { name: leaving?.name ?? "" }),
				size: "sm",
			}).children(
				Ui.dialogFooter(h).children(
					Ui.button(h, { variant: "outline" })
						.attrs(Ui.closeDialog(REMOVE))
						.children(t("workspaces.settings.keep")),
					Ui.button(h, { variant: "destructive" })
						.attrs(Ui.closeDialog(REMOVE))
						.on("click", Message.ConfirmedRemove())
						.children(t("workspaces.settings.confirmRemove")),
				),
			);
			return frame(h, {
				workspaces: h.queries.workspaces,
				user: h.queries.me,
				workspace: workspace.slug,
				onSignOut: Message.ClickedSignOut(),
				current: `${workspaceHref(workspace.slug)}/settings`,
				breadcrumbs: [
					{ label: "Workspaces", href: "/" },
					{ label: workspace.name, href: workspaceHref(workspace.slug) },
					{ label: t("workspaces.settings.crumb") },
				],
				state: shell,
				onChange: (next) => Message.Shell({ shell: next }),
				toasts: toast ? [toast] : [],
				onDismiss: () => Message.Dismissed({}),
			}).children(
				h.div
					.class("dashboard")
					.children(
						Ui.pageHeader(h, { title: t("workspaces.settings.title", { name: workspace.name }) }),
						members,
						h.div.class("columns").children(invite, plan),
						confirm,
					),
			);
		},
	});
