/**
 * The `/ui` showcase that `space dev` serves: every Kit component, drawn with
 * `spacefn/ui/html`, once in the light scheme and once in the dark, side by
 * side. The App's `theme.css` comes after the Kit's, as on its Pages.
 */
import { html, raw, type Html, type HtmlValue } from "../html.ts";
import * as Ui from "./html.ts";

/** One titled block of the gallery. */
const section = (title: string, ...body: ReadonlyArray<HtmlValue>) =>
	html`<section class="ui-showcase-section">
		<h2>${title}</h2>
		<div class="ui-showcase-body">${body}</div>
	</section>`;

const forms = (id: (name: string) => string) =>
	section(
		"Forms",
		Ui.field(
			{},
			html`${Ui.fieldLabel({ for: id("email") }, "Email")}
			${Ui.input({ id: id("email"), type: "email", placeholder: "you@example.com", required: true })}
			${Ui.fieldDescription({}, "We'll never share it.")}`,
		),
		Ui.field(
			{ invalid: true },
			html`${Ui.fieldLabel({ for: id("name") }, "Name")}
			${Ui.input({ id: id("name"), value: "x", invalid: true })}
			${Ui.fieldError({}, "Use at least 2 characters.")}`,
		),
		Ui.field(
			{},
			html`${Ui.fieldLabel({ for: id("password") }, "Password")}
			${Ui.password({ id: id("password"), name: "password", value: "correct horse" })}`,
		),
		Ui.search({ name: "q", label: "Search products", placeholder: "Search products…" }),
		Ui.inputGroup(
			{},
			html`${Ui.inputGroupAddon({}, Ui.icon("search"))}
				<input
					class="ui-input-group-control"
					placeholder="Search orders"
					aria-label="Search orders"
				/>`,
		),
		Ui.field(
			{},
			html`${Ui.fieldLabel({ for: id("status") }, "Status")}
			${Ui.select({
				id: id("status"),
				options: [
					{ value: "open", label: "Open" },
					{ value: "paid", label: "Paid" },
					{ value: "shipped", label: "Shipped" },
				],
				value: "paid",
			})}`,
		),
		Ui.field(
			{},
			html`${Ui.fieldLabel({ for: id("zone") }, "Time zone")}
			${Ui.select({
				id: id("zone"),
				options: Intl.supportedValuesOf("timeZone").map((zone) => ({ value: zone, label: zone })),
				value: "Asia/Yangon",
			})}`,
		),
		Ui.field(
			{},
			html`${Ui.fieldLabel({ for: id("note") }, "Note")}
			${Ui.textarea({ id: id("note"), placeholder: "Anything else?", rows: 2, autoGrow: true, maxRows: 6 })}`,
		),
		Ui.field(
			{},
			html`${Ui.fieldLabel({ for: id("seats") }, "Seats")}
			${Ui.numberField({ id: id("seats"), name: "seats", value: "3", min: 1, max: 20 })}`,
		),
		Ui.field(
			{},
			html`${Ui.fieldLabel({ for: id("attachment") }, "Attachment")}
			${Ui.input({ id: id("attachment"), type: "file" })}`,
		),
		Ui.field(
			{},
			html`${Ui.fieldLabel({ for: id("ship") }, "Ship on")}
			${Ui.datePicker({ id: id("ship"), name: "ship", value: "2026-12-24", label: "Ship on" })}`,
		),
		Ui.field(
			{},
			html`${Ui.fieldLabel({ for: id("at") }, "At")}
			${Ui.timePicker({ id: id("at"), name: "at", value: "09:30", stepMinutes: 15 })}`,
		),
		Ui.field(
			{},
			html`${Ui.fieldLabel({ for: id("due") }, "Due")}
			${Ui.dateField({ id: id("due"), name: "due", value: "2026-12-31T17:00", time: true })}`,
		),
		Ui.field(
			{},
			html`${Ui.fieldLabel({ for: id("stay") }, "Stay")}
			${Ui.dateRangePicker({
				id: id("stay"),
				startName: "from",
				endName: "to",
				start: "2026-12-20",
				end: "2026-12-27",
				label: "Stay",
			})}`,
		),
		Ui.field(
			{},
			html`${Ui.fieldLabel({ for: id("country") }, "Country")}
			${Ui.combobox({
				id: id("country"),
				name: "country",
				label: "Country",
				placeholder: "Pick a country…",
				items: [
					{ value: "fr", label: "France" },
					{ value: "de", label: "Germany" },
					{ value: "jp", label: "Japan" },
					{ value: "mm", label: "Myanmar" },
					{ value: "th", label: "Thailand" },
				],
			})}`,
		),
		Ui.field(
			{},
			html`${Ui.fieldLabel({ for: id("currency") }, "Currency")}
			${Ui.combobox({
				id: id("currency"),
				name: "currency",
				label: "Currency",
				placeholder: "Pick a currency…",
				items: Intl.supportedValuesOf("currency").map((code) => ({ value: code, label: code })),
				value: "MMK",
			})}`,
		),
		Ui.calendar({ name: "day", value: "2026-12-05", label: "Day" }),
		Ui.rangeCalendar({ startName: "out", endName: "back", label: "Trip" }),
		Ui.otp({ name: "code", length: 6, label: "Verification code" }),
		html`<div class="ui-row">
			<label class="ui-row">${Ui.checkbox({ name: "a", checked: true })} Remember me</label>
			<label class="ui-row">${Ui.switchInput({ name: "b", checked: true })} Notifications</label>
		</div>`,
		Ui.radioGroup({
			name: id("plan"),
			label: "Plan",
			value: "pro",
			options: [
				{ value: "free", label: "Free" },
				{ value: "pro", label: "Pro" },
			],
		}),
		Ui.checkboxGroup({
			name: id("notify"),
			label: "Notify me about",
			all: "Everything",
			value: ["orders"],
			options: [
				{ value: "orders", label: "Orders", description: "When one is placed or refunded." },
				{ value: "stock", label: "Low stock" },
				{ value: "reviews", label: "Reviews" },
			],
		}),
		Ui.field(
			{},
			html`${Ui.fieldLabel({ for: id("labels") }, "Labels")}
			${Ui.tagsInput({
				id: id("labels"),
				name: "labels",
				value: ["urgent", "wholesale"],
				placeholder: "Add a label…",
				suggestions: ["gift", "pre-order", "urgent", "wholesale"],
			})}`,
		),
		Ui.dropzone({
			name: "invoices",
			accept: ".pdf,image/*",
			multiple: true,
			title: "Drop invoices here",
			description: "PDF or images, up to 10 MB each",
		}),
		Ui.attachmentGroup(
			{},
			Ui.attachment(
				{ name: "invoice-0412.pdf", size: 248_000, state: "done", href: "#" },
				Ui.button(
					{ variant: "ghost", size: "icon", "aria-label": "Remove invoice-0412.pdf" },
					Ui.icon("x"),
				),
			),
			Ui.attachment({ name: "receipt.png", size: 1_820_000, state: "uploading", progress: 62 }),
			Ui.attachment({ name: "scan.tiff", state: "error", error: "Only PDF or images" }),
		),
		Ui.slider({ label: "Volume", value: 40 }),
		html`<div class="ui-row">
			${Ui.toggle({ pressed: true, "aria-label": "Underline" }, Ui.icon("underline"))}
			${Ui.toggle({ variant: "outline", "aria-label": "Italic" }, Ui.icon("italic"))}
		</div>`,
		Ui.toggleGroup(
			{ type: "single", label: "Alignment" },
			html`${Ui.toggle({ variant: "outline", pressed: true, "aria-label": "Left" }, Ui.icon("align-start-vertical"))}
			${Ui.toggle({ variant: "outline", "aria-label": "Center" }, Ui.icon("align-center-vertical"))}
			${Ui.toggle({ variant: "outline", "aria-label": "Right" }, Ui.icon("align-end-vertical"))}`,
		),
	);

const buttons = () =>
	section(
		"Buttons",
		html`<div class="ui-row">
			${Ui.button({}, "Default")} ${Ui.button({ variant: "secondary" }, "Secondary")}
			${Ui.button({ variant: "outline" }, "Outline")} ${Ui.button({ variant: "ghost" }, "Ghost")}
			${Ui.button({ variant: "destructive" }, "Delete")} ${Ui.button({ variant: "link" }, "Link")}
			${Ui.button({ size: "sm" }, "Small")} ${Ui.button({ size: "lg" }, "Large")}
			${Ui.button({ size: "icon", "aria-label": "Add" }, Ui.icon("plus"))}
			${Ui.button({ disabled: true }, Ui.spinner({}), "Saving")}
		</div>`,
		Ui.buttonGroup(
			{},
			html`${Ui.button({ variant: "outline" }, "Day")}${Ui.button({ variant: "outline" }, "Week")}${Ui.button(
				{ variant: "outline" },
				"Month",
			)}`,
		),
	);

const overlays = (id: (name: string) => string) =>
	section(
		"Overlays",
		html`<div class="ui-row">
			${Ui.button({ variant: "outline", ...Ui.openDialog(id("dialog")) }, "Open dialog")}
			${Ui.dialog(
				{
					id: id("dialog"),
					title: "Rename product",
					description: "Pick a name customers will see.",
				},
				html`${Ui.field(
					{},
					html`${Ui.fieldLabel({ for: id("product") }, "Name")}${Ui.input({
						id: id("product"),
						value: "Linen shirt",
					})}`,
				)}
				${Ui.dialogFooter(
					{},
					html`${Ui.button({ variant: "outline", ...Ui.closeDialog(id("dialog")) }, "Cancel")}
					${Ui.button({ ...Ui.closeDialog(id("dialog")) }, "Save")}`,
				)}`,
			)}
			${Ui.button({ variant: "destructive", ...Ui.openDialog(id("confirm")) }, "Delete product")}
			${Ui.alertDialog(
				{
					id: id("confirm"),
					title: "Delete this product?",
					description: "Its orders stay, but it can't be sold again.",
				},
				Ui.dialogFooter(
					{},
					html`${Ui.button({ variant: "outline", ...Ui.closeDialog(id("confirm")) }, "Cancel")}
					${Ui.button({ variant: "destructive", ...Ui.closeDialog(id("confirm")) }, "Delete")}`,
				),
			)}
			${Ui.button({ variant: "outline", ...Ui.openDialog(id("sheet")) }, "Open sheet")}
			${Ui.sheet(
				{ id: id("sheet"), title: "Edit profile", description: "Changes save when you're done." },
				html`${Ui.field(
					{},
					html`${Ui.fieldLabel({ for: id("handle") }, "Handle")}${Ui.input({
						id: id("handle"),
						value: "@linen",
					})}`,
				)}
				${Ui.dialogFooter({}, Ui.button({ ...Ui.closeDialog(id("sheet")) }, "Save"))}`,
			)}
			${Ui.button({ variant: "outline", ...Ui.openDialog(id("drawer")) }, "Open drawer")}
			${Ui.drawer(
				{ id: id("drawer"), title: "Filters", description: "Narrow the orders down." },
				Ui.dialogFooter({}, Ui.button({ ...Ui.closeDialog(id("drawer")) }, "Apply")),
			)}
			${Ui.button({ variant: "outline", ...Ui.openMenu(id("menu")) }, "Actions", Ui.icon("chevron-down"))}
			${Ui.dropdown(
				{ id: id("menu"), label: "Actions" },
				html`${Ui.menuItem({}, Ui.icon("pencil"), "Edit", Ui.menuShortcut({}, "⌘E"))}
				${Ui.menuItem({}, Ui.icon("copy"), "Duplicate")} ${Ui.menuSeparator({})}
				${Ui.menuItem({ variant: "destructive" }, Ui.icon("trash"), "Delete")}`,
			)}
			${Ui.button({ variant: "outline", ...Ui.openPopover(id("popover")) }, "Popover")}
			${Ui.popover({ id: id("popover") }, html`<p>Popovers hold short, non-modal content.</p>`)}
			${Ui.button({ variant: "outline", ...Ui.tooltipFor(id("tip")) }, "Hover me")}
			${Ui.tooltip({ id: id("tip") }, "A tooltip")}
			${Ui.button({ variant: "outline", ...Ui.openDialog(id("palette")) }, "Command", Ui.kbd({}, "⌘K"))}
			${Ui.command({
				id: id("palette"),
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
			})}
		</div>`,
		html`<div
			data-context-menu="${id("context")}"
			style="display: grid; place-items: center; block-size: 6rem; border: 1px dashed var(--border); border-radius: var(--radius-md); color: var(--muted-foreground)"
		>
			Right-click here
		</div>`,
		Ui.contextMenu(
			{ id: id("context"), label: "Order" },
			html`${Ui.menuItem({}, Ui.icon("eye"), "Open")}
			${Ui.menuItem({}, Ui.icon("copy"), "Copy link")} ${Ui.menuSeparator({})}
			${Ui.menuItem({ variant: "destructive" }, Ui.icon("trash"), "Delete")}`,
		),
		Ui.menubar(
			{ label: "Editor" },
			html`<button>File</button><button>Edit</button><button>View</button>`,
		),
		html`<div class="ui-row">
			${Ui.button(
				{
					variant: "outline",
					"data-showcase-toast": "",
				},
				"Show toast",
			)}
		</div>`,
		Ui.toast({ title: "Order shipped", description: "Tracking number sent.", variant: "success" }),
	);

const navigation = (id: (name: string) => string) =>
	section(
		"Navigation",
		Ui.breadcrumb({
			items: [{ label: "Home", href: "#" }, { label: "Orders", href: "#" }, { label: "#1042" }],
		}),
		Ui.tabs({
			id: id("tabs"),
			value: "overview",
			label: "Order",
			items: [
				{ value: "overview", label: "Overview", content: "Two items, paid by card." },
				{ value: "history", label: "History", content: "Placed, paid, shipped." },
				{ value: "notes", label: "Notes", content: "No notes yet." },
			],
		}),
		Ui.pageTabs({
			items: [
				{ href: "#", label: "All", current: true },
				{ href: "#", label: "Open" },
				{ href: "#", label: "Archived" },
			],
		}),
		Ui.pagination({ page: 2, pages: 9, href: (page: number) => `#page-${page}` }),
		Ui.navigationMenu({
			id: id("nav"),
			items: [
				{ label: "Docs", href: "#" },
				{ label: "Guides", href: "#" },
			],
		}),
	);

const display = (id: (name: string) => string) =>
	section(
		"Display",
		Ui.card(
			{},
			html`${Ui.cardHeader(
				{},
				html`${Ui.cardTitle({}, "Revenue")}${Ui.cardDescription({}, "Last 7 days")}${Ui.cardAction(
					{},
					Ui.badge({ variant: "secondary" }, "+12%"),
				)}`,
			)}
			${Ui.cardContent(
				{},
				Ui.chart({
					type: "bar",
					label: "Revenue by day",
					categories: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
					series: [{ name: "Revenue", values: [120, 180, 150, 240, 210, 300, 260] }],
				}),
			)}`,
		),
		Ui.chart({
			type: "line",
			label: "Orders",
			categories: ["Jan", "Feb", "Mar", "Apr", "May"],
			series: [
				{ name: "Online", values: [30, 42, 38, 51, 60] },
				{ name: "In store", values: [20, 18, 26, 24, 30] },
			],
		}),
		Ui.chart({
			type: "area",
			label: "Visitors",
			categories: ["Jan", "Feb", "Mar", "Apr", "May"],
			series: [{ name: "Visitors", values: [400, 520, 480, 610, 700] }],
		}),
		Ui.chart({
			type: "bar",
			label: "Sales by channel",
			categories: ["Q1", "Q2", "Q3", "Q4"],
			series: [
				{ name: "Online", values: [42, 51, 60, 72] },
				{ name: "Retail", values: [30, 28, 35, 33] },
				{ name: "Partners", values: [12, 18, 15, 22] },
			],
		}),
		Ui.chart({
			type: "bar",
			label: "Sales by channel, stacked",
			categories: ["Q1", "Q2", "Q3", "Q4"],
			stacked: true,
			series: [
				{ name: "Online", values: [42, 51, 60, 72] },
				{ name: "Retail", values: [30, 28, 35, 33] },
				{ name: "Partners", values: [12, 18, 15, 22] },
			],
		}),
		html`<div
			style="display: grid; grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); gap: 1.5rem"
		>
			${Ui.pieChart({
				label: "Visitors by browser",
				slices: [
					{ name: "Chrome", value: 275 },
					{ name: "Safari", value: 200 },
					{ name: "Firefox", value: 187 },
					{ name: "Edge", value: 173 },
					{ name: "Other", value: 90 },
				],
			})}
			${Ui.pieChart({
				label: "Visitors by browser",
				donut: true,
				slices: [
					{ name: "Chrome", value: 275 },
					{ name: "Safari", value: 200 },
					{ name: "Firefox", value: 187 },
				],
			})}
			${Ui.radialChart({
				label: "Today's goals",
				max: 100,
				format: (n: number) => `${n}%`,
				items: [
					{ name: "Move", value: 82 },
					{ name: "Exercise", value: 64 },
					{ name: "Stand", value: 45 },
				],
			})}
			${Ui.radialChart({
				label: "Uptime",
				gauge: true,
				max: 100,
				format: (n: number) => `${n}%`,
				items: [{ name: "Uptime", value: 99.2 }],
			})}
		</div>`,
		Ui.alert(
			{},
			html`${Ui.icon("info")}${Ui.alertTitle({}, "Heads up")}${Ui.alertDescription({}, "Prices change on Monday.")}`,
		),
		Ui.alert(
			{ variant: "destructive" },
			html`${Ui.icon("circle-exclamation-point")}${Ui.alertTitle({}, "Payment failed")}${Ui.alertDescription({}, "The card was declined.")}`,
		),
		html`<div class="ui-row">
			${Ui.badge({}, "Paid")} ${Ui.badge({ variant: "secondary" }, "Draft")}
			${Ui.badge({ variant: "outline" }, "Archived")}
			${Ui.badge({ variant: "destructive" }, "Refunded")}
			${Ui.avatar({ fallback: "AL", alt: "Ada Lovelace" })} ${Ui.kbd({}, "⌘K")} ${Ui.spinner({})}
		</div>`,
		Ui.progress({ value: 60, label: "Upload" }),
		Ui.itemGroup(
			{},
			html`${Ui.item(
				{ variant: "outline" },
				html`${Ui.itemMedia({}, Ui.icon("package"))}${Ui.itemContent(
					{},
					html`${Ui.itemTitle({}, "Linen shirt")}${Ui.itemDescription({}, "12 in stock")}`,
				)}${Ui.itemActions({}, Ui.button({ variant: "outline", size: "sm" }, "Edit"))}`,
			)}`,
		),
		Ui.tableContainer(
			{},
			Ui.table(
				{},
				html`${Ui.tableHeader(
					{},
					Ui.tableRow(
						{},
						html`${Ui.tableHead({}, "Order")}${Ui.tableHead({}, "Status")}${Ui.tableHead({}, "Total")}`,
					),
				)}
				${Ui.tableBody(
					{},
					html`${Ui.tableRow(
						{},
						html`${Ui.tableCell({}, "#1042")}${Ui.tableCell({}, Ui.badge({}, "Paid"))}${Ui.tableCell({}, "$84.00")}`,
					)}
					${Ui.tableRow(
						{},
						html`${Ui.tableCell({}, "#1041")}${Ui.tableCell({}, Ui.badge({ variant: "secondary" }, "Open"))}${Ui.tableCell(
							{},
							"$12.50",
						)}`,
					)}`,
				)}`,
			),
		),
		dataTable(),
		Ui.empty(
			{},
			html`${Ui.emptyMedia({}, Ui.icon("inbox"))}${Ui.emptyTitle({}, "No orders yet")}${Ui.emptyDescription(
				{},
				"Orders show here once customers buy.",
			)}`,
		),
		html`<div class="ui-stack">
			${Ui.skeleton({ style: "block-size: 1rem; inline-size: 60%" })}${Ui.skeleton({
				style: "block-size: 1rem; inline-size: 40%",
			})}
		</div>`,
		Ui.accordion({
			name: id("faq"),
			items: [
				{ title: "Shipping", content: "Ships in two days.", open: true },
				{ title: "Returns", content: "Free within 30 days." },
			],
		}),
		Ui.collapsible({ title: "More details" }, html`<p>Collapsible content.</p>`),
		Ui.separator({}),
		Ui.carousel({ label: "Products", items: ["Linen shirt", "Wool coat", "Canvas tote"] }),
		Ui.tree({
			label: "Files",
			items: [
				{
					label: "app",
					open: true,
					children: [
						{ label: "entry.ts", href: "#" },
						{ label: "theme.css", href: "#", current: true },
					],
				},
				{ label: "infra", children: [{ label: "app.ts", href: "#" }] },
			],
		}),
		Ui.resizable(
			{ direction: "horizontal", style: "block-size: 6rem" },
			html`${Ui.resizablePanel({ size: 2 }, "One")}${Ui.resizableHandle({ withHandle: true })}${Ui.resizablePanel({}, "Two")}`,
		),
		Ui.scrollArea(
			{ label: "Tags", style: "max-block-size: 6rem" },
			html`${Array.from({ length: 12 }, (_, i) => html`<p>Tag ${i + 1}</p>`)}`,
		),
		Ui.codeBlock({
			code: 'export const app = App.make({ name: "shop" });',
			language: "ts",
			title: "infra/app.ts",
		}),
		Ui.trace({
			label: "GET /orders",
			spans: [
				{ id: "a", name: "GET /orders", start: 0, duration: 42, status: "ok" },
				{ id: "b", parentId: "a", name: "Query orders", start: 4, duration: 30, status: "ok" },
				{ id: "c", parentId: "b", name: "db.select", start: 6, duration: 22, status: "error" },
			],
		}),
	);

const shell = (id: (name: string) => string) =>
	section(
		"Shell",
		html`<div class="ui-showcase-shell">
			${Ui.sidebar(
				{ id: id("sidebar"), label: "Shop" },
				html`${Ui.sidebarHeader({}, html`<strong>Shop</strong>`)}
				${Ui.sidebarContent(
					{},
					Ui.sidebarGroup(
						{ label: "Store" },
						Ui.sidebarMenu(
							{},
							html`${Ui.sidebarLink({ href: "#", label: "Orders", icon: "package", current: true, badge: "3" })}
							${Ui.sidebarLink({ href: "#", label: "Products", icon: "shirt" })}
							${Ui.sidebarLink({ href: "#", label: "Customers", icon: "users" })}`,
						),
					),
				)}`,
			)}
			<div class="ui-stack">
				<div class="ui-row">
					${Ui.sidebarTrigger({ sidebar: id("sidebar") })} ${Ui.themeToggle({})}
				</div>
				${Ui.rail({
					items: [
						{ href: "#", label: "Home", icon: "house", current: true },
						{ href: "#", label: "Orders", icon: "package" },
					],
				})}
			</div>
		</div>`,
	);

const typography = () =>
	section(
		"Typography",
		Ui.prose(
			{},
			html`<h3>Shipping policy</h3>
				<p class="lead">Orders leave the warehouse within two days.</p>
				<p>We ship with <code>tracked</code> post, and send the number when it leaves.</p>
				<ul>
					<li>Free over $50</li>
					<li>Returns within 30 days</li>
				</ul>
				<blockquote>“Arrived in a day, beautifully packed.”</blockquote>`,
		),
		html`<div style="max-inline-size: 20rem">
			${Ui.aspectRatio(
				{ ratio: "16 / 9" },
				html`<div
					style="position: absolute; inset: 0; display: grid; place-items: center; background: var(--muted); color: var(--muted-foreground)"
				>
					16 / 9
				</div>`,
			)}
		</div>`,
	);

const HOUR = 3_600_000;

const dataDisplay = () => {
	const now = Date.now();
	return section(
		"Data display",
		Ui.statGroup(
			{},
			html`${Ui.stat({
				label: "Revenue",
				value: "$48,210",
				change: 12.5,
				changeLabel: "vs last month",
				icon: "dollar-sign",
				trend: [32, 35, 31, 38, 42, 40, 48],
			})}
			${Ui.stat({
				label: "Churn",
				value: "2.1%",
				change: -0.4,
				changeLabel: "vs last month",
				invert: true,
				trend: [2.8, 2.6, 2.7, 2.4, 2.3, 2.1],
				trendType: "line",
			})}`,
		),
		html`<div class="ui-row">
			${Ui.status({ tone: "success", pulse: true }, "Online")}
			${Ui.status({ tone: "warning" }, "Degraded")} ${Ui.status({ tone: "destructive" }, "Down")}
			${Ui.status({ tone: "info" }, "Deploying")} ${Ui.status({}, "Paused")}
		</div>`,
		Ui.meter({
			label: "Storage",
			value: 12.4,
			max: 16,
			valueText: "12.4 of 16 GB",
			warn: 12,
			danger: 15,
		}),
		Ui.meter({ label: "API calls", value: 41_200, max: 100_000, valueText: "41,200 of 100,000" }),
		Ui.descriptionList({
			items: [
				{ term: "Order", detail: "#1042" },
				{ term: "Status", detail: Ui.badge({ variant: "secondary" }, "Shipped") },
				{
					term: "Tracking",
					detail: html`<code>1Z999AA10123456784</code>
						${Ui.copyButton({ value: "1Z999AA10123456784", label: "Copy tracking number" })}`,
				},
				{ term: "Placed", detail: Ui.relativeTime({ date: now - 26 * HOUR }) },
			],
		}),
		Ui.timeline({
			label: "Order history",
			items: [
				{ title: "Delivered", at: now - 2 * HOUR, icon: "check", tone: "success" },
				{
					title: "Out for delivery",
					description: "With DHL Express",
					at: now - 9 * HOUR,
					icon: "truck",
				},
				{ title: "Payment failed, then retried", at: now - 30 * HOUR, tone: "warning" },
				{ title: "Order placed", description: "By Ada Lovelace", time: "Dec 3, 10:42" },
			],
		}),
		html`<div class="ui-row">
			${Ui.avatarGroup({
				label: "Assignees",
				max: 3,
				items: [
					{ fallback: "AL", alt: "Ada Lovelace" },
					{ fallback: "GH", alt: "Grace Hopper" },
					{ fallback: "AT", alt: "Alan Turing" },
					{ fallback: "KJ", alt: "Katherine Johnson" },
					{ fallback: "LT", alt: "Linus Torvalds" },
				],
			})}
			${Ui.copyButton({ value: "sk_live_8f2c", variant: "outline", size: "sm", label: "Copy key" }, "Copy key")}
			${Ui.sparkline({ values: [4, 6, 3, 8, 7, 9, 12], type: "bar", label: "Orders this week", style: "inline-size: 6rem" })}
		</div>`,
	);
};

/** A sortable list, with and without grips, and a kanban board. */
const sortable = () => {
	const add = (title: string) =>
		Ui.button(
			{ variant: "ghost", size: "icon", "aria-label": `Add a card to ${title}` },
			Ui.icon("plus"),
		);
	const card = (id: string, title: string, tag: string) => ({
		id,
		label: title,
		content: html`<div style="display: grid; gap: 0.375rem; justify-items: start">
			${title} ${Ui.badge({ variant: "secondary" }, tag)}
		</div>`,
	});
	return section(
		"Sortable",
		Ui.sortableList({
			label: "Priorities",
			handle: true,
			items: [
				{ id: "billing", content: "Fix the billing export" },
				{ id: "search", content: "Speed up search" },
				{ id: "onboarding", content: "Rewrite onboarding emails" },
			],
		}),
		Ui.sortableList({
			label: "Checkout steps",
			items: [
				{ id: "cart", content: "Cart" },
				{ id: "shipping", content: "Shipping" },
				{ id: "payment", content: "Payment" },
			],
		}),
		Ui.kanban({
			label: "Tasks",
			columns: [
				{
					id: "todo",
					title: "To do",
					add: add("To do"),
					cards: [
						card("t1", "Draft the launch post", "Docs"),
						card("t2", "Audit the API keys", "Security"),
					],
				},
				{
					id: "doing",
					title: "In progress",
					add: add("In progress"),
					cards: [card("t3", "Dark mode charts", "Design")],
				},
				{ id: "done", title: "Done", cards: [] },
			],
		}),
	);
};

const chat = (id: (name: string) => string) => {
	const now = Date.now();
	const ada = { fallback: "AL", alt: "Ada Lovelace" };
	return section(
		"Chat",
		Ui.messageScroller(
			{ label: "Chat with Ada", older: true, id: id("chat"), style: "block-size: 22rem" },
			html`${Ui.marker({}, "Yesterday")}
			${Ui.message({
				author: "Ada Lovelace",
				avatar: ada,
				at: now - 26 * HOUR,
				now,
				body: Ui.bubbleGroup(
					{ label: "Ada Lovelace" },
					html`${Ui.bubble({}, "Did the engine run the Bernoulli numbers?")}
					${Ui.bubble({}, "I left notes on the third table.")}`,
				),
				actions: Ui.button(
					{ variant: "ghost", size: "icon", "aria-label": "More" },
					Ui.icon("ellipsis"),
				),
			})}
			${Ui.marker({}, "Today")}
			${Ui.message({
				author: "You",
				avatar: { fallback: "ME" },
				at: now - 2 * HOUR,
				now,
				side: "own",
				body: Ui.bubbleGroup(
					{ side: "own", label: "You" },
					html`${Ui.bubble({}, "It did, on the second try.")}
					${Ui.bubble({}, "Your notes were right about the loop.")}`,
				),
			})}
			${Ui.marker({ variant: "note", icon: "clock" }, "Grace Hopper joined")}
			${Ui.message({
				author: "Ada Lovelace",
				avatar: ada,
				at: now - 10 * 60_000,
				now,
				body: Ui.bubbleGroup(
					{ label: "Ada Lovelace" },
					html`${Ui.bubble({ tone: "warning" }, "The fourth table still has a carry error.")}
					${Ui.bubble({}, "Can you look before Friday?")}`,
				),
			})}`,
		),
		html`<div class="ui-row">
			${Ui.button({ variant: "outline", size: "sm", "data-showcase-incoming": id("chat") }, "Receive a message")}
		</div>`,
		Ui.composer({
			attach: Ui.button(
				{ variant: "ghost", size: "icon", type: "button", "aria-label": "Attach a file" },
				Ui.icon("plus"),
			),
			"data-showcase-chat": id("chat"),
		}),
	);
};

const feedback = (id: (name: string) => string) => {
	const now = Date.now();
	const github = Ui.button({ variant: "outline" }, "Continue with GitHub");
	return section(
		"Feedback and pages",
		Ui.banner(
			{
				tone: "info",
				dismissible: true,
				action: Ui.button({ size: "sm", variant: "outline" }, "Details"),
			},
			"Scheduled maintenance on Sunday, 02:00–04:00 UTC.",
		),
		Ui.banner({ tone: "warning", dismissible: true }, "Your trial ends in 3 days."),
		Ui.banner(
			{ tone: "destructive" },
			"Your last payment failed. Update your card to keep your plan.",
		),
		Ui.banner({ tone: "success", dismissible: true }, "Your domain is verified."),
		html`<div class="ui-row">
			${Ui.notifications({
				id: id("inbox"),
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
			${Ui.notifications({ id: id("inbox-empty"), items: [], label: "Alerts" })}
		</div>`,
		Ui.errorPage({
			status: 404,
			actions: html`${Ui.buttonLink({ href: "#" }, "Go home")}
			${Ui.buttonLink({ href: "#", variant: "outline" }, "Contact support")}`,
		}),
		Ui.errorPage({ status: 500, actions: Ui.button({ variant: "outline" }, "Try again") }),
		Ui.login({
			id: id("login"),
			description: "Welcome back to Acme.",
			forgotHref: "#",
			providers: github,
			footer: html`No account? <a href="#">Sign up</a>`,
		}),
		Ui.signup({
			id: id("signup"),
			confirm: true,
			providers: github,
			terms: html`I agree to the <a href="#">terms</a>`,
			footer: html`Have an account? <a href="#">Sign in</a>`,
		}),
	);
};

const layoutNav = (id: (name: string) => string) => {
	const steps = [
		{ title: "Cart", description: "3 items" },
		{ title: "Shipping", description: "Where it goes" },
		{ title: "Payment" },
		{ title: "Review" },
	];
	return section(
		"Layout and navigation",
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
		Ui.toolbar({
			label: "Filter orders",
			filters: html`${Ui.search({ placeholder: "Filter orders…", label: "Filter orders" })}
			${Ui.button({ variant: "outline", size: "sm" }, html`${Ui.icon("circle-plus")} Status`)}`,
			actions: html`${Ui.button({ variant: "outline", size: "sm" }, "View")}
			${Ui.button({ size: "sm" }, "Export")}`,
		}),
		Ui.stepper({ label: "Checkout", steps, current: 2 }),
		Ui.cluster(
			{ gap: 8, align: "start" },
			html`${Ui.stepper({ label: "Setup", steps, current: 1, orientation: "vertical" })}
			${Ui.switcher({
				id: id("workspace"),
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
			})}`,
		),
		Ui.tabs({
			id: id("count-tabs"),
			value: "open",
			label: "Tickets",
			items: [
				{ value: "open", label: "Open", count: 8, content: "Eight tickets need a reply." },
				{ value: "pending", label: "Pending", count: 3, content: "Three wait on a customer." },
				{ value: "closed", label: "Closed", content: "Closed this week." },
			],
		}),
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
	);
};

const column = (scheme: "light" | "dark") => {
	const id = (name: string) => `${name}-${scheme}`;
	return html`<div class="ui-showcase-column" style="color-scheme: ${scheme}">
		<h1>${scheme === "light" ? "Light" : "Dark"}</h1>
		${buttons()} ${forms(id)} ${overlays(id)} ${navigation(id)} ${display(id)} ${dataDisplay()}
		${sortable()} ${chat(id)} ${feedback(id)} ${layoutNav(id)} ${typography()} ${shell(id)}
	</div>`;
};

const STYLE = `
.ui-showcase { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(36rem, 100%), 1fr)); }
.ui-showcase-column { display: flex; flex-direction: column; gap: 2rem; padding: 1.5rem; min-inline-size: 0;
	background: var(--background); color: var(--foreground); }
.ui-showcase-section { display: flex; flex-direction: column; gap: 1rem; }
.ui-showcase-section > h2 { font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted-foreground); }
.ui-showcase-body { display: flex; flex-direction: column; gap: 1rem; }
.ui-showcase-shell { display: flex; gap: 1rem; block-size: 18rem; border: 1px solid var(--border); border-radius: var(--radius-lg); overflow: hidden; }
`;

/** The showcase page. `css` and `client` are the URLs Vite serves the Kit's stylesheet and client script at. */

const orders = [
	["#1048", "Ada Lovelace", "Paid", "$84.00"],
	["#1047", "Alan Turing", "Open", "$12.50"],
	["#1046", "Grace Hopper", "Paid", "$230.00"],
	["#1045", "Edsger Dijkstra", "Refunded", "$45.10"],
	["#1044", "Barbara Liskov", "Open", "$9.99"],
	["#1043", "Ken Thompson", "Paid", "$61.25"],
	["#1042", "Margaret Hamilton", "Paid", "$118.40"],
	["#1041", "Donald Knuth", "Open", "$27.00"],
] as const;

/** A data table: search, a facet, the columns menu, selection, row menus and a sticky header. */
const dataTable = () =>
	Ui.tableBlock(
		{},
		html`${Ui.tableToolbar(
			{},
			html`<input
					class="ui-input ui-table-filter"
					type="search"
					placeholder="Filter orders…"
					aria-label="Filter orders"
				/>
				${Ui.tableFacet({ id: "orders-status", label: "Status", selected: ["Paid"] })}
				${Ui.dropdown(
					{ id: "orders-status", label: "Status" },
					html`${Ui.menuItem({ checked: true }, html`Paid${Ui.menuShortcut({}, "4")}`)}
					${Ui.menuItem({ checked: false }, html`Open${Ui.menuShortcut({}, "3")}`)}
					${Ui.menuItem({ checked: false }, html`Refunded${Ui.menuShortcut({}, "1")}`)}`,
				)}
				${Ui.tableColumns({ id: "orders-columns" })}
				${Ui.dropdown(
					{ id: "orders-columns", label: "Columns" },
					html`${Ui.menuItem({ checked: true }, "Customer")}${Ui.menuItem({ checked: true }, "Status")}${Ui.menuItem(
						{ checked: true },
						"Total",
					)}`,
				)}`,
		)}
		${Ui.tableBulk({}, Ui.button({ variant: "outline", size: "sm" }, "Delete"))}
		${Ui.tableContainer(
			{ style: "max-block-size: 16rem" },
			Ui.table(
				{ "data-density": "compact" },
				html`${Ui.tableHeader(
					{},
					Ui.tableRow(
						{},
						html`${Ui.tableSelectCell({ head: true }, Ui.tableSelect({ all: true }))}${Ui.tableHead(
							{ "data-sticky": "" },
							"Order",
						)}${Ui.tableHead({}, "Customer")}${Ui.tableHead({}, "Status")}${Ui.tableHead(
							{ "data-align": "end" },
							"Total",
						)}${Ui.tableHead({ "aria-label": "Actions" })}`,
					),
				)}
				${Ui.tableBody(
					{},
					orders.map(([id, customer, status, total]) => {
						const menu = `order-${id.slice(1)}`;
						return Ui.tableRow(
							{},
							html`${Ui.tableSelectCell({}, Ui.tableSelect({ name: "orders", value: id }))}${Ui.tableCell(
								{ "data-sticky": "" },
								id,
							)}${Ui.tableCell({}, customer)}${Ui.tableCell(
								{},
								Ui.badge({ variant: status === "Paid" ? "default" : "secondary" }, status),
							)}${Ui.tableCell({ "data-align": "end" }, total)}${Ui.tableCell(
								{ "data-align": "end" },
								html`${Ui.tableRowActions({ id: menu })}${Ui.dropdown(
									{ id: menu, label: "Row actions" },
									html`${Ui.menuItem({}, "View")}${Ui.menuItem({}, "Refund")}${Ui.menuSeparator()}${Ui.menuItem(
										{ variant: "destructive" },
										"Delete",
									)}`,
								)}`,
							)}`,
						);
					}),
				)}`,
			),
		)}`,
	);

export const showcase = (urls: {
	readonly css: ReadonlyArray<string>;
	readonly client: string;
}): Html =>
	html`<!doctype html>
		<html lang="en">
			<head>
				<meta charset="utf-8" />
				<meta name="viewport" content="width=device-width, initial-scale=1" />
				<title>The Kit</title>
				${urls.css.map((href) => html`<link rel="stylesheet" href="${href}" />`)}
				<style>
					${raw(STYLE)}
				</style>
				<script type="module">
					import { defineUi, toast } from ${raw(JSON.stringify(urls.client))};
					defineUi();
					document.addEventListener("click", (event) => {
						if (event.target.closest("[data-showcase-toast]"))
							toast({ title: "Saved", description: "The product is live.", variant: "success" });
					});
					// The chat demo: messages come in, go out, and older ones load above.
					const bubble = (text, own) => {
						const group = document.createElement("div");
						group.className = "ui-bubble-group";
						group.setAttribute("role", "group");
						group.dataset.side = own ? "own" : "other";
						const one = document.createElement("div");
						one.className = "ui-bubble";
						one.textContent = text;
						group.append(one);
						return group;
					};
					document.addEventListener("click", (event) => {
						const incoming = event.target.closest("[data-showcase-incoming]");
						if (incoming)
							document
								.getElementById(incoming.dataset.showcaseIncoming)
								.append(bubble("Another table checks out.", false));
					});
					document.addEventListener("submit", (event) => {
						const form = event.target.closest("[data-showcase-chat]");
						if (!form) return;
						event.preventDefault();
						const field = form.querySelector("textarea");
						const text = field.value.trim();
						if (text === "") return;
						document.getElementById(form.dataset.showcaseChat).append(bubble(text, true));
						field.value = "";
						field.dispatchEvent(new Event("input", { bubbles: true }));
					});
					document.addEventListener("loadolder", (event) => {
						const top = event.target.querySelector(".ui-message-scroller-top");
						setTimeout(() => top.after(bubble("An older message, loaded above.", false)), 400);
					});
				</script>
			</head>
			<body>
				<main class="ui-showcase">${column("light")} ${column("dark")}</main>
				${Ui.toaster({})}
			</body>
		</html>`;
