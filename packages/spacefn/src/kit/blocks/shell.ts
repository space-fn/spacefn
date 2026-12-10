/**
 * `Ui.Shell.view(h, options)`: an App's frame around a Page. It draws a sidebar of
 * the App's Pages, a top bar with breadcrumbs, a ⌘K palette of those Pages,
 * the theme toggle and an account menu, and the toasts a Command's result
 * flashes. Its state (`Shell.state`) lives in the Page's Model, like any
 * other: the shell sends the new state with `onChange` for the Page to keep.
 *
 * ```ts
 * model: Schema.Struct({ shell: Ui.Shell.state, ... }),
 * init: () => ({ shell: Ui.Shell.init, ... }),
 * update: {
 *   Shell: ($, { shell }) => Ui.Shell.update($.model.shell, shell, $.evolve({ shell: () => shell })),
 * },
 * subscriptions: ($) => [
 *   Ui.Shell.shortcut($.model.shell, (shell) => Message.Shell({ shell })),
 *   ...Ui.Shell.expire($.model.toasts, (id) => Message.Dismiss({ id })),
 * ],
 * view: (h, model) =>
 *   Ui.Shell.view(h, {
 *     app: "Mini Shopify",
 *     nav: [{ label: "Orders", href: "/orders", icon: "package" }],
 *     current: "/orders",
 *     state: model.shell,
 *     onChange: (shell) => Message.Shell({ shell }),
 *   }).children(...page),
 * ```
 */
import { Effect, Schema, Stream } from "effect";
import { Command, Component, Subscription, type View } from "effect/ui";
import { HtmlSubscription } from "effect/ui/html";
import { Dialog } from "effect/ui/kit";

import * as Ui from "../builders.ts";
import { KitCommand } from "../commands.ts";
import type { Crumb } from "../components/breadcrumb/breadcrumb.ts";
import { applyScheme, nextScheme } from "../components/theme-toggle/theme-toggle.client.ts";
import type { H } from "../core/effect.ts";
import { menu, type MenuEntry } from "../headless.ts";
import type { IconName } from "../icons/names.ts";
import { kitText } from "../lang.ts";

/** What the shell keeps between messages: the palette, the account menu, the scheme. */
const state = Schema.Struct({
	/** The ⌘K palette is open. */
	palette: Schema.Boolean,
	/** The palette's search. */
	query: Schema.String,
	/** The palette's highlighted Page, among those the search finds. */
	active: Schema.Number,
	/** The account menu is open. */
	menu: Schema.Boolean,
	/** The colour scheme the theme toggle shows. */
	scheme: Schema.Literals(["system", "light", "dark"]),
	/**
	 * The hrefs of the sidebar links whose pages under them were shown or hidden by
	 * hand: each is the other way from its default, open around the current Page.
	 */
	toggled: Schema.Array(Schema.String),
});
export type ShellState = typeof state.Type;

/** Pins the colour scheme in the browser and remembers it, as the theme toggle asks. */
const ApplyScheme = Command.make(
	KitCommand.ApplyScheme,
	{ args: { scheme: Schema.Literals(["system", "light", "dark"]) } },
	({ scheme }) =>
		Effect.sync(() => {
			if (typeof document !== "undefined") applyScheme(scheme);
			return Component.noop;
		}),
);

/** A Page of the App, in the sidebar and the palette. */
export interface ShellLink {
	readonly label: string;
	readonly href: string;
	readonly icon?: IconName | undefined;
	/** The sidebar group it's under. */
	readonly group?: string | undefined;
	/** A count at the end of its sidebar link. */
	readonly badge?: string | undefined;
	/** More words the palette finds it by. */
	readonly keywords?: ReadonlyArray<string> | undefined;
	/** The pages under it, drawn nested in the sidebar with a button to show or hide them. */
	readonly children?: ReadonlyArray<ShellLink> | undefined;
}

/** A section of the App, an icon on the rail: such as Mail beside Calendar. */
export interface ShellRailLink {
	readonly label: string;
	readonly href: string;
	readonly icon: IconName;
	/** More words the palette finds it by. */
	readonly keywords?: ReadonlyArray<string> | undefined;
	/**
	 * More hrefs whose Pages are this section's, such as `/w/acme/issues` for
	 * Issues at `/w/acme/projects`. The section whose href or `match` is the
	 * longest prefix of the current Page is marked.
	 */
	readonly match?: ReadonlyArray<string> | undefined;
	/** Marks it current, or not, whatever the current Page is. */
	readonly current?: boolean | undefined;
}

/** A hit from the App's own search, in the palette under the matching Pages. */
export interface ShellResult {
	readonly label: string;
	readonly href: string;
	readonly icon?: IconName | undefined;
	/** A few words at its end, such as where it is: `Issue · Billing`. */
	readonly hint?: string | undefined;
}

/** One toast, such as a Command's result: `{ id, title, variant: "success" }`. */
export interface ShellToast {
	readonly id: string;
	readonly title: string;
	readonly description?: string | undefined;
	readonly variant?: "default" | "success" | "error" | undefined;
	/** How long it shows with `Shell.expire`, in milliseconds; 5000 by default, 0 keeps it. */
	readonly duration?: number | undefined;
}

export interface ShellOptions<M> {
	/** The App's name, at the top of the sidebar. */
	readonly app: string;
	/** The App's mark, an image's URL, beside its name at the top of the sidebar. */
	readonly logo?: string | undefined;
	/**
	 * More at the top of the sidebar, under the App's name: such as a
	 * `Ui.switcher` of the user's workspaces.
	 */
	readonly header?: unknown;
	/**
	 * The sidebar's links. Leave it out, with a `rail`, for a rail alone: the
	 * sidebar is then drawn only for its `header` or `sidebar` content.
	 */
	readonly nav?: ReadonlyArray<ShellLink> | undefined;
	/**
	 * The App's sections, as a narrow bar of icons at the start edge, before
	 * the sidebar: the one holding the current Page is marked. With `nav`, the
	 * sidebar lists the current section's Pages beside it.
	 */
	readonly rail?: ReadonlyArray<ShellRailLink> | undefined;
	/** The current Page's href: its link is marked current. */
	readonly current?: string | undefined;
	readonly breadcrumbs?: ReadonlyArray<Crumb> | undefined;
	/** Who is signed in, at the foot of the sidebar and as the account menu's trigger. */
	readonly user?: { readonly name: string; readonly email?: string | undefined } | undefined;
	/** The account menu's items, such as "Sign out". */
	readonly account?: ReadonlyArray<MenuEntry> | undefined;
	readonly onAccount?: ((value: string) => M) | undefined;
	/**
	 * Where the account menu's trigger goes: an icon in the top bar (the
	 * default), or the user's avatar at the rail's foot, with a `rail`.
	 */
	readonly accountAt?: "top" | "rail" | undefined;
	/** More in the top bar, before the theme toggle: such as `Ui.notifications`. */
	readonly actions?: unknown;
	/** More at the rail's foot, above the account menu: such as a help link. */
	readonly railFooter?: unknown;
	readonly state: ShellState;
	readonly onChange: (state: ShellState) => M;
	readonly toasts?: ReadonlyArray<ShellToast> | undefined;
	readonly onDismiss?: ((id: string) => M) | undefined;
	/**
	 * The App's own search hits for `state.query`, such as a Query's, listed under
	 * the matching Pages; the arrow keys and Enter range over both.
	 */
	readonly results?: ReadonlyArray<ShellResult> | undefined;
	/** The search for `results` is running: the palette says so. */
	readonly loading?: boolean | undefined;
	/** More in the sidebar, under the links: such as a `Ui.tree` with actions of its own. */
	readonly sidebar?: unknown;
}

const SIDEBAR = "ui-shell-sidebar";

/** Every link and the links under it, in nav order, each under its top link's group. */
const flatten = (
	nav: ReadonlyArray<ShellLink | ShellRailLink>,
	group?: string,
): ReadonlyArray<ShellLink> =>
	nav.flatMap((link: ShellLink) => {
		const own = group === undefined ? link : { ...link, group };
		return [own, ...flatten(link.children ?? [], own.group)];
	});

/** How long a prefix of the current Page `href` is: its length, or -1 when it isn't one. */
const prefixLength = (href: string, current: string): number => {
	const base = href.replace(/\/$/, "");
	return current === href || href === "/" || current.startsWith(`${base}/`) ? base.length : -1;
};

/** The rail's current section: its own `current`, else the longest href or `match` prefix. */
const currentSection = (
	rail: ReadonlyArray<ShellRailLink>,
	current: string | undefined,
): ShellRailLink | undefined => {
	const marked = rail.find((link) => link.current === true);
	if (marked !== undefined || current === undefined) return marked;
	let best: ShellRailLink | undefined;
	let length = -1;
	for (const link of rail) {
		if (link.current === false) continue;
		for (const href of [link.href, ...(link.match ?? [])]) {
			const own = prefixLength(href, current);
			if (own > length) [best, length] = [link, own];
		}
	}
	return best;
};

/** Whether the shell draws a sidebar: for its links, or for the content put in it. */
const hasSidebar = <M>(o: ShellOptions<M>): boolean =>
	o.rail === undefined || (o.nav ?? []).length > 0 || o.header != null || o.sidebar != null;

/** The Pages the palette finds: the rail's sections, then the sidebar's links. */
const paletteLinks = <M>(o: ShellOptions<M>): ReadonlyArray<ShellLink | ShellRailLink> => {
	const nav = o.nav ?? [];
	const hrefs = new Set(flatten(nav).map((link) => link.href));
	return [...(o.rail ?? []).filter((link) => !hrefs.has(link.href)), ...nav];
};

/** Whether the link or one under it is the current Page. */
const holds = (link: ShellLink, current: string | undefined): boolean =>
	current !== undefined &&
	(link.href === current || (link.children ?? []).some((child) => holds(child, current)));

/** The links the palette's search finds, in nav order. */
const paletteMatches = (nav: ReadonlyArray<ShellLink | ShellRailLink>, query: string) => {
	const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
	return flatten(nav).filter((link) => {
		const text = [link.label, link.group ?? "", ...(link.keywords ?? [])].join(" ").toLowerCase();
		return words.every((word) => text.includes(word));
	});
};

const initials = (name: string) =>
	name
		.split(/\s+/)
		.filter(Boolean)
		.slice(0, 2)
		.map((word) => word[0]!.toUpperCase())
		.join("");

/** How long a toast shows, in milliseconds, as the Datastar toasts do. */
const TOAST_DURATION = 5000;

/** For a Page that draws `Ui.Shell.view`: its state, the ⌘K key, the scheme and the toasts' time. */
const helpers = {
	state,
	init: {
		palette: false,
		query: "",
		active: 0,
		menu: false,
		scheme: "system",
		toggled: [],
	} as ShellState,
	/** ⌘K, or Ctrl+K, opens the palette: one of the Page's `subscriptions`. */
	shortcut: <M>(state: ShellState, onChange: (state: ShellState) => M) =>
		HtmlSubscription.shortcuts([
			{
				key: "k",
				mod: true,
				whileTyping: true,
				message: onChange({ ...state, palette: !state.palette, query: "", active: 0 }),
			},
		]),
	/**
	 * Closes each toast after its `duration`, 5 seconds by default, by sending
	 * `onDismiss` with its id: spread it into the Page's `subscriptions`.
	 */
	expire: <M>(
		toasts: ReadonlyArray<ShellToast>,
		onDismiss: (id: string) => M,
	): ReadonlyArray<Subscription.Subscription<M>> =>
		toasts
			.filter((toast) => (toast.duration ?? TOAST_DURATION) > 0)
			.map((toast) =>
				Subscription.make("ui-shell-toast", toast.id, (id) =>
					Stream.fromEffect(
						Effect.as(Effect.sleep(toast.duration ?? TOAST_DURATION), onDismiss(id)),
					),
				),
			),
	/**
	 * The Page's step for a new shell state: `next`, and the scheme pinned
	 * when the theme toggle changed it.
	 */
	update: <S extends { readonly run: (command: never) => unknown }>(
		previous: ShellState,
		next: ShellState,
		step: S,
	): S =>
		previous.scheme === next.scheme
			? step
			: (step as unknown as { readonly run: (command: unknown) => S }).run(
					ApplyScheme.make({ scheme: next.scheme }),
				),
} as const;

/** A sidebar link, and the pages under it with a button to show or hide them. */
const linkView = <M>(h: H<M>, o: ShellOptions<M>, link: ShellLink): View.Input<M> => {
	const plain = {
		href: link.href,
		label: link.label,
		...(link.icon ? { icon: link.icon } : {}),
		...(link.badge ? { badge: link.badge } : {}),
		current: link.href === o.current,
	};
	if (link.children === undefined || link.children.length === 0)
		return Ui.sidebarLink(h, plain).key(link.href);
	const toggled = o.state.toggled.includes(link.href);
	const open = holds(link, o.current) !== toggled;
	const id = `${h.id("ui-shell-branch")}-${link.href}`;
	return h.li
		.class("ui-sidebar-menu-item")
		.key(link.href)
		.children(
			h.div.class("ui-sidebar-branch").children(
				h.button
					.class("ui-sidebar-chevron")
					.attrs({
						type: "button",
						"aria-expanded": open ? "true" : "false",
						"aria-controls": id,
						"aria-label": kitText("shell.pagesUnder", { label: link.label }),
					})
					.on(
						"click",
						o.onChange({
							...o.state,
							toggled: toggled
								? o.state.toggled.filter((href) => href !== link.href)
								: [...o.state.toggled, link.href],
						}),
					)
					.children(Ui.icon(h, "chevron-right", { "aria-hidden": "true" })),
				h.a
					.class("ui-sidebar-link")
					.attrs({ href: link.href, "aria-current": plain.current ? "page" : undefined })
					.children(
						link.icon ? Ui.icon(h, link.icon) : null,
						h.span.children(link.label),
						link.badge ? h.span.class("ui-sidebar-badge").children(link.badge) : null,
					),
			),
			h.ul
				.class("ui-sidebar-menu", "ui-sidebar-submenu")
				.attrs({ id, hidden: open ? undefined : "" })
				.children(...link.children.map((child) => linkView(h, o, child))),
		);
};

const sidebarView = <M>(h: H<M>, o: ShellOptions<M>) => {
	const nav = o.nav ?? [];
	const groups = [...new Set(nav.map((link) => link.group))];
	return Ui.sidebar(h, { id: SIDEBAR, label: o.app }).children(
		Ui.sidebarHeader(h).children(
			h.a
				.class("ui-shell-brand")
				.attrs({ href: "/" })
				.children(
					o.logo === undefined
						? null
						: h.img.class("ui-shell-logo").attrs({ src: o.logo, alt: "" }),
					h.span.children(o.app),
				),
			(o.header ?? null) as View.Input<M>,
		),
		Ui.sidebarContent(h).children(
			...groups.map((group) =>
				Ui.sidebarGroup(h, group === undefined ? {} : { label: group }).children(
					Ui.sidebarMenu(h).children(
						...nav.filter((link) => link.group === group).map((link) => linkView(h, o, link)),
					),
				),
			),
			(o.sidebar ?? null) as View.Input<M>,
		),
		// The rail's account menu shows the user already.
		o.user && !railAccount(o)
			? Ui.sidebarFooter(h).children(
					h.div
						.class("ui-shell-user")
						.children(
							Ui.avatar(h, { fallback: initials(o.user.name) }),
							h.div.children(
								h.div.class("ui-shell-user-name").children(o.user.name),
								o.user.email ? h.div.class("ui-shell-user-email").children(o.user.email) : null,
							),
						),
				)
			: null,
	);
};

const paletteView = <M>(h: H<M>, o: ShellOptions<M>) => {
	const state = o.state;
	const matches = paletteMatches(paletteLinks(o), state.query);
	const results = o.results ?? [];
	const entries: ReadonlyArray<ShellResult> = [...matches, ...results];
	const active = Math.min(state.active, Math.max(0, entries.length - 1));
	const close = o.onChange({ ...state, palette: false, query: "", active: 0 });
	const id = h.id("ui-shell-palette");
	const itemId = (index: number) => `${id}-item-${index}`;
	return Dialog(h, {
		key: "ui-shell-palette",
		props: { open: state.palette, modal: true },
		onEmit: {
			RequestedOpen: () => o.onChange({ ...state, palette: true }),
			RequestedClose: () => close,
			Settled: () => undefined,
		},
		view: (parts) =>
			(parts.portal(h.div) ?? h.div.attrs({ hidden: "" })).children(
				parts.backdrop(h.div.class("ui-shell-backdrop")),
				parts.popup(h.div.class("ui-shell-palette")).children(
					parts.title(h.h2.class("ui-sr-only")).children("Go to a page"),
					h.form
						.class("ui-command")
						.attrs({ method: "get", action: entries[active]?.href ?? o.current ?? "/" })
						.children(
							h.div.class("ui-command-search").children(
								Ui.icon(h, "search", { "aria-hidden": "true" }),
								h.input
									.class("ui-command-input")
									.attrs({
										type: "search",
										role: "combobox",
										"aria-expanded": "true",
										"aria-controls": `${id}-list`,
										"aria-autocomplete": "list",
										"aria-activedescendant": entries.length > 0 ? itemId(active) : undefined,
										"aria-label": kitText("shell.searchPages"),
										autocomplete: "off",
										placeholder: kitText("shell.searchPlaceholder"),
									})
									.value(state.query)
									.on("input", ({ value }) => o.onChange({ ...state, query: value, active: 0 }))
									.on(
										"keydown",
										({ key }) =>
											key === "ArrowDown"
												? o.onChange({
														...state,
														active: (active + 1) % Math.max(1, entries.length),
													})
												: key === "ArrowUp"
													? o.onChange({
															...state,
															active: (active - 1 + entries.length) % Math.max(1, entries.length),
														})
													: undefined,
										{ preventDefault: true },
									),
							),
							h.div
								.class("ui-command-list")
								.attrs({
									id: `${id}-list`,
									role: "listbox",
									"aria-label": kitText("pagination.pages"),
								})
								.children(
									...matches.map((link, index) =>
										h.a
											.class("ui-command-item")
											// One list of every group: a Page may be linked from two.
											.key(`${link.group ?? ""}\u0000${link.href}`)
											.attrs({
												id: itemId(index),
												role: "option",
												href: link.href,
												"aria-selected": index === active ? "true" : "false",
											})
											.children(link.icon ? Ui.icon(h, link.icon) : null, link.label),
									),
									results.length > 0
										? h.div
												.class("ui-command-group")
												.attrs({ role: "group", "aria-label": kitText("shell.results") })
												.children(
													h.div
														.class("ui-command-group-label")
														.attrs({ "aria-hidden": "true" })
														.children(kitText("shell.results")),
													...results.map((result, index) =>
														h.a
															.class("ui-command-item")
															.key(`\u0001${result.href}`)
															.attrs({
																id: itemId(matches.length + index),
																role: "option",
																href: result.href,
																"aria-selected":
																	matches.length + index === active ? "true" : "false",
															})
															.children(
																result.icon ? Ui.icon(h, result.icon) : null,
																result.label,
																result.hint === undefined
																	? null
																	: h.span.class("ui-command-hint").children(result.hint),
															),
													),
												)
										: null,
									o.loading === true
										? h.p
												.class("ui-command-loading")
												.attrs({ role: "status" })
												.children(kitText("shell.searching"))
										: entries.length === 0
											? h.p
													.class("ui-command-empty")
													.attrs({ "data-show": "" })
													.children("No pages found.")
											: null,
								),
						),
				),
			),
	});
};

const topBarView = <M>(h: H<M>, o: ShellOptions<M>) => {
	const state = o.state;
	return h.header.class("ui-shell-top").children(
		hasSidebar(o) ? Ui.sidebarTrigger(h, { sidebar: SIDEBAR }) : null,
		o.breadcrumbs && o.breadcrumbs.length > 0
			? Ui.breadcrumb(h, { items: o.breadcrumbs })
			: h.span.class("ui-shell-spacer"),
		h.div.class("ui-shell-actions").children(
			Ui.button(h, { variant: "outline", size: "sm" })
				.class("ui-shell-search")
				.attrs({ "aria-haspopup": "dialog", "aria-keyshortcuts": "Meta+K Control+K" })
				.on("click", o.onChange({ ...state, palette: true, query: "", active: 0 }))
				.children(
					Ui.icon(h, "search", { "aria-hidden": "true" }),
					h.span.children("Search"),
					Ui.kbd(h).children("⌘K"),
				),
			(o.actions ?? null) as View.Input<M>,
			Ui.themeToggleButton(h, { scheme: state.scheme }).on(
				"click",
				o.onChange({ ...state, scheme: nextScheme(state.scheme) }),
			),
			o.user && o.account && o.onAccount && !accountOnRail(o)
				? menu(h, {
						key: "ui-shell-account",
						open: state.menu,
						items: o.account,
						trigger: { icon: "user", label: `Account: ${o.user.name}` },
						variant: "ghost",
						onOpenChange: (open) => o.onChange({ ...state, menu: open }),
						onPick: o.onAccount,
					})
				: null,
		),
	);
};

/** Whether the account menu's trigger is the avatar at the rail's foot. */
const accountOnRail = <M>(o: ShellOptions<M>): boolean =>
	o.accountAt === "rail" && o.rail !== undefined;

/** Whether the rail draws the account menu, user and all. */
const railAccount = <M>(o: ShellOptions<M>): boolean =>
	Boolean(o.user && o.account && o.onAccount) && accountOnRail(o);

const railView = <M>(h: H<M>, o: ShellOptions<M>, rail: ReadonlyArray<ShellRailLink>) => {
	const state = o.state;
	const section = currentSection(rail, o.current);
	const account =
		o.user && o.account && o.onAccount && accountOnRail(o)
			? menu(h, {
					key: "ui-shell-account",
					open: state.menu,
					items: o.account,
					trigger: {
						avatar: { fallback: initials(o.user.name), size: "sm" },
						label: `Account: ${o.user.name}`,
					},
					header: [
						h.div.class("ui-shell-user-name").children(o.user.name),
						o.user.email ? h.div.class("ui-shell-user-email").children(o.user.email) : null,
					],
					onOpenChange: (open) => o.onChange({ ...state, menu: open }),
					onPick: o.onAccount,
				})
			: null;
	const footer =
		o.railFooter == null && account === null
			? undefined
			: ([
					...(Array.isArray(o.railFooter) ? o.railFooter : [o.railFooter ?? null]),
					account,
				] as View.Children<M, never>);
	return Ui.rail(h, {
		items: rail.map((link) => ({
			href: link.href,
			label: link.label,
			icon: link.icon,
			current: link === section,
		})),
		...(footer === undefined ? {} : { footer }),
	});
};

const toastsView = <M>(h: H<M>, o: ShellOptions<M>) =>
	h.section
		.class("ui-toaster", "ui-shell-toaster")
		.attrs({ "aria-label": kitText("notifications.label") })
		.children(
			...(o.toasts ?? []).map((toast) =>
				h.div
					.class("ui-toast")
					.key(toast.id)
					.attrs({
						role: toast.variant === "error" ? "alert" : "status",
						"data-variant":
							toast.variant === undefined || toast.variant === "default"
								? undefined
								: toast.variant,
					})
					.children(
						toast.variant === "success" ? Ui.icon(h, "circle-check") : null,
						toast.variant === "error" ? Ui.icon(h, "circle-exclamation-point") : null,
						h.div
							.class("ui-toast-content")
							.children(
								h.div.class("ui-toast-title").children(toast.title),
								toast.description
									? h.div.class("ui-toast-description").children(toast.description)
									: null,
							),
						o.onDismiss
							? h.button
									.class("ui-toast-close")
									.attrs({ type: "button", "aria-label": kitText("toast.dismiss") })
									.on("click", o.onDismiss(toast.id))
									.children(Ui.icon(h, "x"))
							: null,
					),
			),
		);

/**
 * The App's frame: sidebar, top bar, ⌘K palette and toasts. It returns the
 * Page's `<main>`, framed, so `.children(...)` puts the Page's content in it.
 */
const view = <M>(h: H<M>, o: ShellOptions<M>) =>
	h.main
		.class("ui-shell-main")
		.attrs({ id: "main", tabindex: "-1" })
		.forward((main) =>
			h.div
				.class("ui-shell")
				.children(
					h.a.class("ui-shell-skip").attrs({ href: "#main" }).children("Skip to content"),
					o.rail === undefined ? null : railView(h, o, o.rail),
					hasSidebar(o) ? sidebarView(h, o) : null,
					h.div.class("ui-shell-body").children(topBarView(h, o), main),
					paletteView(h, o),
					toastsView(h, o),
				),
		);

/**
 * The shell block: `Shell.view(h, options)` draws it; `Shell.state` is what
 * the Page keeps of it in its Model.
 */
export const Shell = {
	view,
	...helpers,
	/** The links the palette's search finds, in nav order. */
	matches: paletteMatches,
} as const;
