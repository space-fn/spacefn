import { Effect, Schema } from "effect";
import { Html as EffectHtml, HtmlServer } from "effect/ui/html";
import { describe, expect, it } from "vitest";

import * as Ui from "../../src/kit/builders.ts";
import * as html from "../../src/kit/html.ts";

/** Markup with comments gone and each tag's attributes sorted, so both renderers compare. */
const normalize = (markup: string) =>
	markup
		.replace(/<!--.*?-->/gs, "")
		.replace(/&#39;|&#x27;/g, "'")
		.replace(
			/<([a-zA-Z][\w-]*)((?:\s+[^\s=>]+(?:="[^"]*")?)*)\s*(\/?)>/g,
			(_, tag: string, attrs: string) => {
				const list = [...attrs.matchAll(/([^\s=>]+)(?:="([^"]*)")?/g)].map(([, name, value]) =>
					value === undefined || value === "" ? name! : `${name}="${value}"`,
				);
				return `<${tag}${list
					.sort()
					.map((a) => ` ${a}`)
					.join("")}>`;
			},
		);

const renderEffect = async (view: (h: EffectHtml.H<never>) => unknown) => {
	const C = EffectHtml.component({ name: "Case", model: Schema.Null, message: Schema.Never }).make({
		init: () => null,
		update: {},
		view: (h) => view(h) as never,
	});
	const { html: out } = await Effect.runPromise(HtmlServer.renderToHtml(C, {}));
	return normalize(out);
};

const OPTIONS: Record<string, object> = {
	accordion: {
		items: [
			{ title: "One", content: "First", open: true },
			{ title: "Two", content: "Second" },
		],
		name: "faq",
	},
	collapsible: { title: "More", open: true },
	alert: { variant: "destructive" },
	avatar: { src: "/a.png", alt: "Ada", fallback: "AL" },
	badge: { variant: "secondary" },
	breadcrumb: { items: [{ label: "Home", href: "/" }, { label: "Orders" }] },
	bubble: { side: "own", tone: "destructive" },
	bubbleGroup: { side: "own", label: "Ada" },
	message: {
		author: "Ada",
		avatar: { fallback: "AL" },
		at: "2026-12-05T09:00:00Z",
		now: Date.parse("2026-12-05T10:00:00Z"),
		side: "own",
		body: "Hello",
		actions: "Reply",
	},
	marker: { variant: "note", icon: "clock" },
	messageScroller: { label: "Chat with Ada", older: true, loading: true, id: "chat" },
	composer: { name: "text", label: "Reply", maxRows: 4, attach: "Attach", sendLabel: "Post" },
	button: { variant: "outline", size: "sm" },
	buttonLink: { href: "/orders", variant: "ghost" },
	buttonGroup: {},
	carousel: { label: "Products", items: ["One", "Two"] },
	chart: {
		type: "bar",
		label: "Sales",
		categories: ["Mon", "Tue"],
		series: [{ name: "Orders", values: [3, 5] }],
	},
	pieChart: {
		label: "Browsers",
		slices: [
			{ name: "Chrome", value: 60 },
			{ name: "Safari", value: 40 },
		],
		donut: true,
	},
	radialChart: {
		label: "Goals",
		items: [
			{ name: "Steps", value: 7200, max: 10000 },
			{ name: "Sleep", value: 6 },
		],
		max: 8,
		gauge: true,
	},
	checkbox: { name: "agree", checked: true },
	switchInput: { name: "on" },
	radioGroup: {
		name: "plan",
		label: "Plan",
		options: [
			{ value: "a", label: "A" },
			{ value: "b", label: "B" },
		],
		value: "a",
	},
	alertDialog: { id: "ad", title: "Delete?", description: "It can't be undone." },
	aspectRatio: { ratio: "16 / 9" },
	drawer: { id: "dr", title: "Filters" },
	sheet: { id: "sh", title: "Edit", side: "left" },
	toggleGroup: { type: "single", label: "Align" },
	codeBlock: { code: "const a = 1;", language: "ts" },
	command: {
		id: "cmd",
		groups: [{ label: "Pages", items: [{ label: "Orders", href: "/orders" }] }],
	},
	dialog: { id: "d", title: "Rename", description: "Pick a name" },
	dropdown: { id: "m", label: "Actions" },
	field: { invalid: true },
	fieldLabel: { for: "x" },
	hoverCard: { id: "hc" },
	input: { name: "email", type: "email", placeholder: "you@example.com" },
	inputGroupAddon: {},
	item: {},
	label: { for: "x" },
	menubar: { label: "Main" },
	menuItem: { href: "/x", variant: "destructive" },
	tableBulk: { count: 2 },
	tableSelect: { value: "a", name: "ids", checked: true },
	tableSelectCell: { head: true },
	tableRowActions: { id: "row-a" },
	tableFacet: { id: "status", label: "Status", selected: ["Paid", "Open"] },
	tableColumns: { id: "cols" },
	navigationMenu: { id: "nav", items: [{ label: "Docs", href: "/docs" }] },
	otp: { length: 6, name: "code" },
	pageTabs: {
		items: [
			{ href: "/a", label: "A", current: true },
			{ href: "/b", label: "B", count: 12 },
		],
	},
	pagination: { page: 2, pages: 5, href: (page: number) => `?page=${page}` },
	popover: { id: "p" },
	progress: { value: 40 },
	rail: { items: [{ href: "/", label: "Home", icon: "house", current: true }] },
	resizable: { direction: "horizontal" },
	resizableHandle: { withHandle: true },
	resizablePanel: { size: 2 },
	scrollArea: {},
	select: { name: "s", options: [{ value: "a", label: "A" }], value: "a", searchable: true },
	separator: {},
	sidebar: { id: "sb" },
	sidebarGroup: { label: "Shop" },
	sidebarLink: { href: "/orders", label: "Orders", icon: "package", current: true },
	sidebarTrigger: { sidebar: "sb" },
	slider: { min: 0, max: 10, value: 3 },
	spinner: {},
	textarea: { name: "t", rows: 2, autoGrow: true, maxRows: 6 },
	toast: { title: "Saved", description: "All good", variant: "success" },
	toggle: { pressed: true },
	tooltip: { id: "tt" },
	trace: {
		spans: [
			{ id: "a", name: "GET /", start: 0, duration: 10, status: "ok" },
			{ id: "b", parentId: "a", name: "db", start: 2, duration: 5, status: "error" },
		],
	},
	tree: { items: [{ label: "src", open: true, children: [{ label: "a.ts", href: "/a" }] }] },
	themeToggleButton: { scheme: "dark" },
	checkboxGroup: {
		name: "tags",
		label: "Tags",
		all: "All tags",
		value: ["a"],
		options: [
			{ value: "a", label: "A" },
			{ value: "b", label: "B", description: "Second" },
			{ value: "c", label: "C", disabled: true },
		],
	},
	dateField: { name: "on", value: "2026-12-24T09:30", time: true, min: "2026-01-01T00:00" },
	password: { name: "pw", value: "x", autocomplete: "new-password", label: "Password" },
	search: { name: "q", value: "tea", label: "Search" },
	numberField: { name: "n", value: "2", min: 0, max: 9, step: 1, label: "Seats" },
	tagsInput: {
		name: "t",
		id: "t",
		value: ["a", "b"],
		draft: "c",
		suggestions: ["c"],
		label: "Tags",
	},
	dropzone: {
		name: "docs",
		accept: ".pdf,image/*",
		multiple: true,
		title: "Drop invoices",
		description: "PDF or images",
	},
	attachment: { name: "a.pdf", size: 2400, state: "uploading", progress: 40, href: "/a.pdf" },
	stat: {
		label: "Revenue",
		value: "$48,210",
		change: 12.5,
		changeLabel: "vs last month",
		icon: "clock",
		trend: [3, 5, 4, 8],
	},
	sparkline: { values: [1, 3, 2, 5], type: "bar", label: "Orders" },
	descriptionList: { items: [{ term: "Status", detail: "Paid" }], orientation: "vertical" },
	timeline: {
		label: "History",
		now: 1_800_000_000_000,
		items: [
			{ title: "Placed", time: "Mar 3", icon: "clock", tone: "success" },
			{ title: "Shipped", description: "By DHL", at: 1_799_990_000_000 },
		],
	},
	status: { tone: "success", pulse: true },
	meter: { value: 12, max: 16, label: "Storage", valueText: "12 of 16 GB", warn: 10, id: "m" },
	avatarGroup: {
		items: [{ fallback: "AL" }, { fallback: "GH", alt: "Grace" }],
		max: 1,
		size: "sm",
	},
	copyButton: { value: "sk_123", label: "Copy key" },
	relativeTime: { date: "2026-12-01T10:00:00Z", now: Date.parse("2026-12-05T10:00:00Z") },
	sortableList: {
		label: "Priorities",
		handle: true,
		name: "order",
		items: [
			{ id: "a", content: "Alpha", label: "Alpha" },
			{ id: "b", content: "Beta" },
		],
	},
	kanban: {
		label: "Tasks",
		columns: [
			{ id: "todo", title: "To do", cards: [{ id: "a", content: "Alpha" }], add: "Add" },
			{ id: "done", title: "Done", cards: [] },
		],
	},
	banner: { tone: "warning", action: "Upgrade", dismissible: true, dismissLabel: "Hide" },
	notifications: {
		id: "inbox",
		now: Date.parse("2026-12-05T10:00:00Z"),
		items: [
			{ id: "a", title: "Paid", body: "Order #1", at: "2026-12-05T09:00:00Z" },
			{ id: "b", title: "Shipped", at: "2026-12-04T09:00:00Z", read: true, href: "/o/1" },
			{ id: "c", title: "Ada", at: "2026-12-03T09:00:00Z", avatar: { fallback: "AL" } },
		],
	},
	errorPage: { status: 404, actions: "Go home" },
	login: {
		action: "/login",
		email: "a@b.c",
		error: "Wrong",
		providers: "G",
		footer: "Join",
		forgotHref: "/f",
	},
	signup: { confirm: true, terms: "I agree", footer: "Sign in" },
	pageHeader: { title: "Orders", description: "All orders", breadcrumbs: "Home", actions: "New" },
	toolbar: { label: "Filter orders", filters: "Search", actions: "Export" },
	stepper: {
		label: "Checkout",
		current: 1,
		orientation: "vertical",
		steps: [{ title: "Cart" }, { title: "Shipping", description: "Where to" }, { title: "Pay" }],
	},
	switcher: {
		id: "ws",
		name: "workspace",
		label: "Workspace",
		value: "b",
		items: [
			{ value: "a", label: "Acme", description: "Pro" },
			{ value: "b", label: "Beta", mark: "BT", href: "/b" },
		],
		footer: "Create",
	},
	splitView: { start: "List", end: "Detail", size: 30, label: "Resize list", withHandle: true },
	stack: { gap: 2, align: "start" },
	cluster: { gap: 3, justify: "between", nowrap: true },
};

/** Options only a Page's builder takes, such as the state it keeps in its Model. */
const PAGE_ONLY: Record<string, object> = {
	tagsInput: { state: { value: ["a", "b"], draft: "c" }, onChange: () => undefined },
	banner: { onDismiss: () => undefined },
	notifications: { onRead: () => undefined, onReadAll: () => undefined },
};

const CHILDLESS = new Set([
	"input",
	"checkbox",
	"switchInput",
	"otp",
	"slider",
	"textarea",
	"progress",
	"menuCheck",
	"resizableHandle",
	"tableSelect",
	"dateField",
	"tagsInput",
	"sparkline",
	"relativeTime",
	"sortableList",
	"kanban",
	"notifications",
]);
const takesChildren = (name: string) => !CHILDLESS.has(name);

const HTML_NAME: Record<string, string> = { tableRoot: "table", themeToggleButton: "themeToggle" };

/** Attribute helpers, such as `openDialog(id)`, draw nothing of their own. */
const NOT_DRAWN = new Set([
	"icon",
	"closeDialog",
	"openDialog",
	"openMenu",
	"hoverCardFor",
	"openPopover",
	"tooltipFor",
]);
const names = Object.keys(Ui).filter((name) => !NOT_DRAWN.has(name));

describe("the Kit's renderers", () => {
	it.each(names)("draw the same %s", async (name) => {
		const options = OPTIONS[name] ?? {};
		const effect = await renderEffect((h) => {
			const built = (
				Ui as unknown as Record<
					string,
					(h: unknown, o: object) => { children?: (...c: unknown[]) => unknown }
				>
			)[name]!(h, { ...options, ...PAGE_ONLY[name] });
			return built.children && takesChildren(name) ? built.children("child") : built;
		});
		const helper = (
			html as unknown as Record<string, (o: object, c?: string) => { toString(): string }>
		)[HTML_NAME[name] ?? name];
		expect(helper, `spacefn/kit/html has no ${name}`).toBeDefined();
		expect(effect).toBe(
			normalize(helper!(options, takesChildren(name) ? "child" : undefined).toString()),
		);
	});

	it("draw the same icon", async () => {
		expect(await renderEffect((h) => Ui.icon(h, "search"))).toBe(
			normalize(html.icon("search").toString()),
		);
	});
});
