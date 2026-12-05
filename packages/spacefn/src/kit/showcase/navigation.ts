import { html } from "../../html.ts";
import * as Ui from "../html.ts";
import { type Section, specimen } from "./frame.ts";

const steps = [
	{ title: "Cart", description: "3 items" },
	{ title: "Shipping", description: "Where it goes" },
	{ title: "Payment" },
	{ title: "Review" },
];

const navigation: Section = {
	id: "navigation",
	title: "Navigation",
	description: "Where people are and where they can go: trails, tabs, pages and steps.",
	specimens: [
		specimen(
			"Breadcrumb",
			["breadcrumb"],
			Ui.breadcrumb({
				items: [{ label: "Home", href: "#" }, { label: "Orders", href: "#" }, { label: "#1042" }],
			}),
		),
		specimen(
			"Tabs",
			["tabs"],
			Ui.tabs({
				id: "tabs",
				value: "overview",
				label: "Order",
				items: [
					{ value: "overview", label: "Overview", content: "Two items, paid by card." },
					{ value: "history", label: "History", content: "Placed, paid, shipped." },
					{ value: "notes", label: "Notes", content: "No notes yet." },
				],
			}),
		),
		specimen(
			"Tabs with counts",
			["tabs"],
			Ui.tabs({
				id: "count-tabs",
				value: "open",
				label: "Tickets",
				items: [
					{ value: "open", label: "Open", count: 8, content: "Eight tickets need a reply." },
					{ value: "pending", label: "Pending", count: 3, content: "Three wait on a customer." },
					{ value: "closed", label: "Closed", content: "Closed this week." },
				],
			}),
		),
		specimen(
			"Page tabs",
			["pageTabs"],
			Ui.pageTabs({
				items: [
					{ href: "#", label: "All", current: true },
					{ href: "#", label: "Open" },
					{ href: "#", label: "Archived" },
				],
			}),
		),
		specimen(
			"Pagination",
			["pagination"],
			Ui.pagination({ page: 2, pages: 9, href: (page: number) => `#page-${page}` }),
		),
		specimen(
			"Navigation menu",
			["navigationMenu"],
			Ui.navigationMenu({
				id: "nav",
				items: [
					{ label: "Docs", href: "#" },
					{ label: "Guides", href: "#" },
				],
			}),
		),
		specimen("Stepper", ["stepper"], Ui.stepper({ label: "Checkout", steps, current: 2 }), true),
		specimen(
			"Vertical stepper",
			["stepper"],
			Ui.stepper({ label: "Setup", steps, current: 1, orientation: "vertical" }),
		),
		specimen(
			"Switcher",
			["switcher"],
			Ui.switcher({
				id: "workspace",
				name: "workspace",
				label: "Workspace",
				value: "acme",
				items: [
					{ value: "acme", label: "Acme Inc.", description: "Pro · 12 members" },
					{ value: "beta", label: "Beta Labs", description: "Free · 3 members" },
					{ value: "orbit", label: "Orbit", mark: "OR", description: "Team · 40 members" },
				],
				footer: Ui.menuItem({}, html`${Ui.icon("plus")} Create workspace`),
				style: "inline-size: 16rem",
			}),
		),
	],
};

const layout: Section = {
	id: "layout",
	title: "Layout",
	description: "The frame around content: page headers, toolbars, panes and folds.",
	specimens: [
		specimen(
			"Page header",
			["pageHeader", "pageTabs"],
			Ui.pageHeader(
				{
					title: "Orders",
					description: "Every order across your stores.",
					breadcrumbs: Ui.breadcrumb({
						items: [{ label: "Home", href: "#" }, { label: "Orders" }],
					}),
					actions: html`${Ui.button({ variant: "outline" }, "Export")}
					${Ui.button({}, html`${Ui.icon("plus")} New order`)}`,
				},
				Ui.pageTabs({
					items: [
						{ href: "#", label: "Open", count: 12, current: true },
						{ href: "#", label: "Fulfilled", count: 1284 },
						{ href: "#", label: "Archived" },
					],
				}),
			),
			true,
		),
		specimen(
			"Toolbar",
			["toolbar"],
			Ui.toolbar({
				label: "Filter orders",
				filters: html`${Ui.search({ placeholder: "Filter orders…", label: "Filter orders" })}
				${Ui.button({ variant: "outline", size: "sm" }, html`${Ui.icon("circle-plus")} Status`)}`,
				actions: html`${Ui.button({ variant: "outline", size: "sm" }, "View")}
				${Ui.button({ size: "sm" }, "Export")}`,
			}),
			true,
		),
		specimen(
			"Split view",
			["splitView", "stack"],
			Ui.splitView({
				label: "Resize the list",
				size: 35,
				withHandle: true,
				start: Ui.stack(
					{ gap: 2, style: "padding: 1rem" },
					html`<strong>Inbox</strong>
						<span class="ui-muted">Ada Lovelace</span>
						<span class="ui-muted">Grace Hopper</span>`,
				),
				end: html`<div style="padding: 1rem">Pick a message to read it here.</div>`,
			}),
		),
		specimen(
			"Resizable",
			["resizable", "resizablePanel", "resizableHandle"],
			Ui.resizable(
				{ direction: "horizontal", style: "block-size: 6rem" },
				html`${Ui.resizablePanel({ size: 2 }, "One")}${Ui.resizableHandle({ withHandle: true })}${Ui.resizablePanel({}, "Two")}`,
			),
		),
		specimen(
			"Scroll area",
			["scrollArea"],
			Ui.scrollArea(
				{ label: "Tags", style: "max-block-size: 6rem" },
				html`${Array.from({ length: 12 }, (_, i) => html`<p>Tag ${i + 1}</p>`)}`,
			),
		),
		specimen(
			"Accordion and collapsible",
			["accordion", "collapsible"],
			html`${Ui.accordion({
				name: "faq",
				items: [
					{ title: "Shipping", content: "Ships in two days.", open: true },
					{ title: "Returns", content: "Free within 30 days." },
				],
			})}
			${Ui.collapsible({ title: "More details" }, html`<p>Collapsible content.</p>`)}`,
		),
		specimen(
			"Carousel",
			["carousel"],
			Ui.carousel({ label: "Products", items: ["Linen shirt", "Wool coat", "Canvas tote"] }),
		),
		specimen(
			"Aspect ratio and separator",
			["aspectRatio", "separator"],
			html`${Ui.aspectRatio(
				{ ratio: "16 / 9" },
				html`<div
					style="position: absolute; inset: 0; display: grid; place-items: center; background: var(--muted); color: var(--muted-foreground)"
				>
					16 / 9
				</div>`,
			)}
			${Ui.separator({})}`,
		),
	],
};

export const navigationSections = [navigation] as const;
export const layoutSections = [layout] as const;
