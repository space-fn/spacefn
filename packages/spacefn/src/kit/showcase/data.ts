import { html } from "../../html.ts";
import * as Ui from "../html.ts";
import { type Section, specimen } from "./frame.ts";

const HOUR = 3_600_000;

const display = (now: number): Section => ({
	id: "data-display",
	title: "Data display",
	description: "Numbers, states and records: stats, meters, lists, timelines and the small marks.",
	specimens: [
		specimen(
			"Stats",
			["statGroup", "stat"],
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
			true,
		),
		specimen(
			"Status",
			["status"],
			html`<div class="ui-row" style="flex-wrap: wrap">
				${Ui.status({ tone: "success", pulse: true }, "Online")}
				${Ui.status({ tone: "warning" }, "Degraded")} ${Ui.status({ tone: "destructive" }, "Down")}
				${Ui.status({ tone: "info" }, "Deploying")} ${Ui.status({}, "Paused")}
			</div>`,
		),
		specimen(
			"Badges",
			["badge"],
			html`<div class="ui-row" style="flex-wrap: wrap">
				${Ui.badge({}, "Paid")} ${Ui.badge({ variant: "secondary" }, "Draft")}
				${Ui.badge({ variant: "outline" }, "Archived")}
				${Ui.badge({ variant: "destructive" }, "Refunded")}
			</div>`,
		),
		specimen(
			"Meter and progress",
			["meter", "progress"],
			html`${Ui.meter({
				label: "Storage",
				value: 12.4,
				max: 16,
				valueText: "12.4 of 16 GB",
				warn: 12,
				danger: 15,
			})}
			${Ui.meter({ label: "API calls", value: 41_200, max: 100_000, valueText: "41,200 of 100,000" })}
			${Ui.progress({ value: 60, label: "Upload" })}`,
		),
		specimen(
			"Description list",
			["descriptionList", "relativeTime"],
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
		),
		specimen(
			"Timeline",
			["timeline"],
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
		),
		specimen(
			"Avatars",
			["avatar", "avatarGroup"],
			html`<div class="ui-row">
				${Ui.avatar({ fallback: "AL", alt: "Ada Lovelace" })}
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
			</div>`,
		),
		specimen(
			"Sparkline",
			["sparkline"],
			Ui.sparkline({
				values: [4, 6, 3, 8, 7, 9, 12],
				type: "bar",
				label: "Orders this week",
				style: "inline-size: 8rem",
			}),
		),
		specimen(
			"QR code",
			["qrCode"],
			Ui.qrCode({
				value: "otpauth://totp/Acme:ada%40acme.test?secret=JBSWY3DPEHPK3PXP&issuer=Acme",
				label: "Scan to add Acme to your authenticator",
			}),
		),
		specimen(
			"Item",
			["itemGroup", "item"],
			Ui.itemGroup(
				{},
				Ui.item(
					{ variant: "outline" },
					html`${Ui.itemMedia({}, Ui.icon("package"))}${Ui.itemContent(
						{},
						html`${Ui.itemTitle({}, "Linen shirt")}${Ui.itemDescription({}, "12 in stock")}`,
					)}${Ui.itemActions({}, Ui.button({ variant: "outline", size: "sm" }, "Edit"))}`,
				),
			),
		),
		specimen(
			"Skeleton and spinner",
			["skeleton", "spinner"],
			html`<div class="ui-stack">
					${Ui.skeleton({ style: "block-size: 1rem; inline-size: 60%" })}
					${Ui.skeleton({ style: "block-size: 1rem; inline-size: 40%" })}
				</div>
				${Ui.spinner({})}`,
		),
		specimen(
			"Tree",
			["tree"],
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
		),
		specimen(
			"Trace",
			["trace"],
			Ui.trace({
				label: "GET /orders",
				spans: [
					{ id: "a", name: "GET /orders", start: 0, duration: 42, status: "ok" },
					{ id: "b", parentId: "a", name: "Query orders", start: 4, duration: 30, status: "ok" },
					{ id: "c", parentId: "b", name: "db.select", start: 6, duration: 22, status: "error" },
				],
			}),
			true,
		),
	],
});

const channels = [
	{ name: "Online", values: [42, 51, 60, 72] },
	{ name: "Retail", values: [30, 28, 35, 33] },
	{ name: "Partners", values: [12, 18, 15, 22] },
];
const browsers = [
	{ name: "Chrome", value: 275 },
	{ name: "Safari", value: 200 },
	{ name: "Firefox", value: 187 },
	{ name: "Edge", value: 173 },
	{ name: "Other", value: 90 },
];
const percent = (n: number) => `${n}%`;

const charts: Section = {
	id: "charts",
	title: "Charts",
	description: "Drawn on the server as SVG in the chart colours, with a legend and hover values.",
	specimens: [
		specimen(
			"In a card",
			["card", "chart"],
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
		),
		specimen(
			"Line",
			["chart"],
			Ui.chart({
				type: "line",
				label: "Orders",
				categories: ["Jan", "Feb", "Mar", "Apr", "May"],
				series: [
					{ name: "Online", values: [30, 42, 38, 51, 60] },
					{ name: "In store", values: [20, 18, 26, 24, 30] },
				],
			}),
		),
		specimen(
			"Area",
			["chart"],
			Ui.chart({
				type: "area",
				label: "Visitors",
				categories: ["Jan", "Feb", "Mar", "Apr", "May"],
				series: [{ name: "Visitors", values: [400, 520, 480, 610, 700] }],
			}),
		),
		specimen(
			"Grouped bars",
			["chart"],
			Ui.chart({
				type: "bar",
				label: "Sales by channel",
				categories: ["Q1", "Q2", "Q3", "Q4"],
				series: channels,
			}),
		),
		specimen(
			"Stacked bars",
			["chart"],
			Ui.chart({
				type: "bar",
				label: "Sales by channel, stacked",
				categories: ["Q1", "Q2", "Q3", "Q4"],
				stacked: true,
				series: channels,
			}),
		),
		specimen("Pie", ["pieChart"], Ui.pieChart({ label: "Visitors by browser", slices: browsers })),
		specimen(
			"Donut",
			["pieChart"],
			Ui.pieChart({ label: "Visitors by browser", donut: true, slices: browsers.slice(0, 3) }),
		),
		specimen(
			"Radial",
			["radialChart"],
			Ui.radialChart({
				label: "Today's goals",
				max: 100,
				format: percent,
				items: [
					{ name: "Move", value: 82 },
					{ name: "Exercise", value: 64 },
					{ name: "Stand", value: 45 },
				],
			}),
		),
		specimen(
			"Gauge",
			["radialChart"],
			Ui.radialChart({
				label: "Uptime",
				gauge: true,
				max: 100,
				format: percent,
				items: [{ name: "Uptime", value: 99.2 }],
			}),
		),
	],
};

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

const simpleTable = Ui.tableContainer(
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
);

/** Search, a facet, the columns menu, selection, row menus and a sticky header. */
const dataTable = Ui.tableBlock(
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

const tables: Section = {
	id: "tables",
	title: "Tables",
	description: "A plain table, and a data table with filters, selection and row menus.",
	specimens: [
		specimen("Table", ["table", "tableRow", "tableCell"], simpleTable, true),
		specimen(
			"Data table",
			["tableBlock", "tableToolbar", "tableFacet", "tableSelect", "tableRowActions"],
			dataTable,
			true,
		),
	],
};

export const dataSections = (now: number) => [display(now), charts, tables] as const;
