import { html } from "../../html.ts";
import * as Ui from "../html.ts";
import { type Section, specimen } from "./frame.ts";

const HOUR = 3_600_000;

const alerts = (now: number): Section => ({
	id: "alerts",
	title: "Alerts and banners",
	description: "Messages in the page: alerts inline, banners across the top, toasts in a corner.",
	specimens: [
		specimen(
			"Alert",
			["alert", "alertTitle", "alertDescription"],
			html`${Ui.alert(
				{},
				html`${Ui.icon("info")}${Ui.alertTitle({}, "Heads up")}${Ui.alertDescription({}, "Prices change on Monday.")}`,
			)}
			${Ui.alert(
				{ variant: "destructive" },
				html`${Ui.icon("circle-exclamation-point")}${Ui.alertTitle({}, "Payment failed")}${Ui.alertDescription({}, "The card was declined.")}`,
			)}`,
		),
		specimen(
			"Toast",
			["toast", "toaster"],
			html`${Ui.toast({ title: "Order shipped", description: "Tracking number sent.", variant: "success" })}
				<div class="ui-row">
					${Ui.button({ variant: "outline", "data-showcase-toast": "" }, "Show toast")}
				</div>`,
		),
		specimen(
			"Banners",
			["banner"],
			html`${Ui.banner(
				{
					tone: "info",
					dismissible: true,
					action: Ui.button({ size: "sm", variant: "outline" }, "Details"),
				},
				"Scheduled maintenance on Sunday, 02:00–04:00 UTC.",
			)}
			${Ui.banner({ tone: "warning", dismissible: true }, "Your trial ends in 3 days.")}
			${Ui.banner({ tone: "destructive" }, "Your last payment failed. Update your card to keep your plan.")}
			${Ui.banner({ tone: "success", dismissible: true }, "Your domain is verified.")}`,
			true,
		),
		specimen(
			"Empty",
			["empty"],
			Ui.empty(
				{},
				html`${Ui.emptyMedia({}, Ui.icon("inbox"))}${Ui.emptyTitle({}, "No orders yet")}${Ui.emptyDescription(
					{},
					"Orders show here once customers buy.",
				)}`,
			),
		),
		specimen(
			"Notifications",
			["notifications"],
			html`<div class="ui-row">
				${Ui.notifications({
					id: "inbox",
					items: [
						{
							id: "n1",
							title: "Ada Lovelace commented",
							body: "Looks good, ship it.",
							at: now - 0.2 * HOUR,
							avatar: { fallback: "AL", alt: "Ada Lovelace" },
						},
						{
							id: "n2",
							title: "Order #1048 was paid",
							body: "$84.00 by card",
							at: now - 3 * HOUR,
							icon: "credit-card",
						},
						{ id: "n3", title: "Deploy finished", at: now - 26 * HOUR, icon: "rocket", read: true },
					],
				})}
				${Ui.notifications({ id: "inbox-empty", items: [], label: "Alerts" })}
			</div>`,
		),
	],
});

const dialogs: Section = {
	id: "dialogs",
	title: "Dialogs and sheets",
	description: "Modal layers: they take focus, close on Escape and give it back.",
	specimens: [
		specimen(
			"Dialog",
			["dialog", "openDialog", "dialogFooter"],
			html`${Ui.button({ variant: "outline", ...Ui.openDialog("dialog") }, "Open dialog")}
			${Ui.dialog(
				{ id: "dialog", title: "Rename product", description: "Pick a name customers will see." },
				html`${Ui.field(
					{},
					html`${Ui.fieldLabel({ for: "product" }, "Name")}${Ui.input({ id: "product", value: "Linen shirt" })}`,
				)}
				${Ui.dialogFooter(
					{},
					html`${Ui.button({ variant: "outline", ...Ui.closeDialog("dialog") }, "Cancel")}
					${Ui.button({ ...Ui.closeDialog("dialog") }, "Save")}`,
				)}`,
			)}`,
		),
		specimen(
			"Alert dialog",
			["alertDialog"],
			html`${Ui.button({ variant: "destructive", ...Ui.openDialog("confirm") }, "Delete product")}
			${Ui.alertDialog(
				{
					id: "confirm",
					title: "Delete this product?",
					description: "Its orders stay, but it can't be sold again.",
				},
				Ui.dialogFooter(
					{},
					html`${Ui.button({ variant: "outline", ...Ui.closeDialog("confirm") }, "Cancel")}
					${Ui.button({ variant: "destructive", ...Ui.closeDialog("confirm") }, "Delete")}`,
				),
			)}`,
		),
		specimen(
			"Sheet",
			["sheet"],
			html`${Ui.button({ variant: "outline", ...Ui.openDialog("sheet") }, "Open sheet")}
			${Ui.sheet(
				{ id: "sheet", title: "Edit profile", description: "Changes save when you're done." },
				html`${Ui.field(
					{},
					html`${Ui.fieldLabel({ for: "handle" }, "Handle")}${Ui.input({ id: "handle", value: "@linen" })}`,
				)}
				${Ui.dialogFooter({}, Ui.button({ ...Ui.closeDialog("sheet") }, "Save"))}`,
			)}`,
		),
		specimen(
			"Drawer",
			["drawer"],
			html`${Ui.button({ variant: "outline", ...Ui.openDialog("drawer") }, "Open drawer")}
			${Ui.drawer(
				{ id: "drawer", title: "Filters", description: "Narrow the orders down." },
				Ui.dialogFooter({}, Ui.button({ ...Ui.closeDialog("drawer") }, "Apply")),
			)}`,
		),
		specimen(
			"Command palette",
			["command"],
			html`${Ui.button({ variant: "outline", ...Ui.openDialog("palette") }, "Command", Ui.kbd({}, "⌘K"))}
			${Ui.command({
				id: "palette",
				placeholder: "Go to…",
				groups: [
					{
						label: "Pages",
						items: [
							{ label: "Orders", href: "#orders", icon: "package" },
							{ label: "Products", href: "#products", icon: "shirt" },
							{ label: "Customers", href: "#customers", icon: "users" },
						],
					},
				],
			})}`,
		),
	],
};

/** The Menubar specimen's menus: each trigger opens its own with `openMenu`. */
const barMenus = [
	{ name: "File", items: ["New", "Open…", "Save"] },
	{ name: "Edit", items: ["Undo", "Redo", "Find…"] },
	{ name: "View", items: ["Zoom in", "Zoom out"] },
] as const;

const menus: Section = {
	id: "menus",
	title: "Menus and popovers",
	description: "Light layers anchored to what opened them: menus, popovers and tooltips.",
	specimens: [
		specimen(
			"Dropdown",
			["dropdown", "menuItem", "openMenu"],
			html`${Ui.button({ variant: "outline", ...Ui.openMenu("menu") }, "Actions", Ui.icon("chevron-down"))}
			${Ui.dropdown(
				{ id: "menu", label: "Actions" },
				html`${Ui.menuItem({}, Ui.icon("pencil"), "Edit", Ui.menuShortcut({}, "⌘E"))}
				${Ui.menuItem({}, Ui.icon("copy"), "Duplicate")} ${Ui.menuSeparator({})}
				${Ui.menuItem({ variant: "destructive" }, Ui.icon("trash"), "Delete")}`,
			)}`,
		),
		specimen(
			"Popover and tooltip",
			["popover", "tooltip"],
			html`<div class="ui-row">
				${Ui.button({ variant: "outline", ...Ui.openPopover("popover") }, "Popover")}
				${Ui.popover({ id: "popover" }, html`<p>Popovers hold short, non-modal content.</p>`)}
				${Ui.button({ variant: "outline", ...Ui.tooltipFor("tip") }, "Hover me")}
				${Ui.tooltip({ id: "tip" }, "A tooltip")}
			</div>`,
		),
		specimen(
			"Context menu",
			["contextMenu"],
			html`<div class="sc-target" data-context-menu="context">Right-click here</div>
				${Ui.contextMenu(
					{ id: "context", label: "Order" },
					html`${Ui.menuItem({}, Ui.icon("eye"), "Open")}
					${Ui.menuItem({}, Ui.icon("copy"), "Copy link")} ${Ui.menuSeparator({})}
					${Ui.menuItem({ variant: "destructive" }, Ui.icon("trash"), "Delete")}`,
				)}`,
		),
		specimen(
			"Menubar",
			["menubar", "openMenu"],
			Ui.menubar(
				{ label: "Editor" },
				barMenus.map(
					({ name, items }) =>
						html`${Ui.button({ variant: "ghost", size: "sm", role: "menuitem", ...Ui.openMenu(`menubar-${name}`) }, name)}
						${Ui.dropdown(
							{ id: `menubar-${name}`, label: name },
							html`${items.map((item) => Ui.menuItem({}, item))}`,
						)}`,
				),
			),
		),
	],
};

export const feedbackSections = (now: number) => [alerts(now)] as const;
export const overlaySections = [dialogs, menus] as const;
