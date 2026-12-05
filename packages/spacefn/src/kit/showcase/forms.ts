import { html, type HtmlValue } from "../../html.ts";
import * as Ui from "../html.ts";
import { type Section, specimen } from "./frame.ts";

/** A labelled field around `control`. */
const field = (id: string, label: string, control: HtmlValue, extra: HtmlValue = "") =>
	Ui.field({}, html`${Ui.fieldLabel({ for: id }, label)} ${control} ${extra}`);

const inputs: Section = {
	id: "inputs",
	title: "Text inputs",
	description: "Fields people type into, with labels, help text and errors.",
	specimens: [
		specimen(
			"Field",
			["field", "input"],
			html`${field(
				"sc-email",
				"Email",
				Ui.input({ id: "sc-email", type: "email", placeholder: "you@example.com", required: true }),
				Ui.fieldDescription({}, "We'll never share it."),
			)}
			${Ui.field(
				{ invalid: true },
				html`${Ui.fieldLabel({ for: "sc-name" }, "Name")}
				${Ui.input({ id: "sc-name", value: "x", invalid: true })}
				${Ui.fieldError({}, "Use at least 2 characters.")}`,
			)}`,
		),
		specimen(
			"Password and search",
			["password", "search"],
			html`${field(
				"sc-password",
				"Password",
				Ui.password({ id: "sc-password", name: "password", value: "correct horse" }),
			)}
			${Ui.search({ name: "q", label: "Search products", placeholder: "Search products…" })}`,
		),
		specimen(
			"Input group",
			["inputGroup", "inputGroupAddon"],
			Ui.inputGroup(
				{},
				html`${Ui.inputGroupAddon({}, Ui.icon("search"))}
					<input
						class="ui-input-group-control"
						placeholder="Search orders"
						aria-label="Search orders"
					/>`,
			),
		),
		specimen(
			"Textarea",
			["textarea"],
			field(
				"sc-note",
				"Note",
				Ui.textarea({
					id: "sc-note",
					placeholder: "Anything else? It grows as you type.",
					rows: 2,
					autoGrow: true,
					maxRows: 6,
				}),
			),
		),
		specimen(
			"Number",
			["numberField"],
			field(
				"sc-seats",
				"Seats",
				Ui.numberField({ id: "sc-seats", name: "seats", value: "3", min: 1, max: 20 }),
			),
		),
	],
};

const choices: Section = {
	id: "choices",
	title: "Choices",
	description: "Picking one or many: selects, comboboxes, checks, radios, tags and codes.",
	specimens: [
		specimen(
			"Select",
			["select"],
			html`${field(
				"sc-status",
				"Status",
				Ui.select({
					id: "sc-status",
					options: [
						{ value: "open", label: "Open" },
						{ value: "paid", label: "Paid" },
						{ value: "shipped", label: "Shipped" },
					],
					value: "paid",
				}),
			)}
			${field(
				"sc-zone",
				"Time zone",
				Ui.select({
					id: "sc-zone",
					options: Intl.supportedValuesOf("timeZone").map((zone) => ({ value: zone, label: zone })),
					value: "Asia/Yangon",
				}),
			)}`,
		),
		specimen(
			"Combobox",
			["combobox"],
			html`${field(
				"sc-country",
				"Country",
				Ui.combobox({
					id: "sc-country",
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
				}),
			)}
			${field(
				"sc-currency",
				"Currency",
				Ui.combobox({
					id: "sc-currency",
					name: "currency",
					label: "Currency",
					placeholder: "Pick a currency…",
					items: Intl.supportedValuesOf("currency").map((code) => ({ value: code, label: code })),
					value: "MMK",
				}),
			)}`,
		),
		specimen(
			"Checkbox and switch",
			["checkbox", "switchInput"],
			html`<label class="ui-row">${Ui.checkbox({ name: "a", checked: true })} Remember me</label>
				<label class="ui-row"
					>${Ui.switchInput({ name: "b", checked: true })} Notifications</label
				>`,
		),
		specimen(
			"Radio group",
			["radioGroup"],
			Ui.radioGroup({
				name: "sc-plan",
				label: "Plan",
				value: "pro",
				options: [
					{ value: "free", label: "Free" },
					{ value: "pro", label: "Pro" },
				],
			}),
		),
		specimen(
			"Checkbox group",
			["checkboxGroup"],
			Ui.checkboxGroup({
				name: "sc-notify",
				label: "Notify me about",
				all: "Everything",
				value: ["orders"],
				options: [
					{ value: "orders", label: "Orders", description: "When one is placed or refunded." },
					{ value: "stock", label: "Low stock" },
					{ value: "reviews", label: "Reviews" },
				],
			}),
		),
		specimen(
			"Tags",
			["tagsInput"],
			field(
				"sc-labels",
				"Labels",
				Ui.tagsInput({
					id: "sc-labels",
					name: "labels",
					value: ["urgent", "wholesale"],
					placeholder: "Add a label…",
					suggestions: ["gift", "pre-order", "urgent", "wholesale"],
				}),
			),
		),
		specimen("Slider", ["slider"], Ui.slider({ label: "Volume", value: 40 })),
		specimen(
			"One-time code",
			["otp"],
			Ui.otp({ name: "code", length: 6, label: "Verification code" }),
		),
	],
};

const dates: Section = {
	id: "dates",
	title: "Dates and times",
	description: "Typed a part at a time, or picked from the Kit's own calendar and time list.",
	specimens: [
		specimen(
			"Date picker",
			["datePicker"],
			field(
				"sc-ship",
				"Ship on",
				Ui.datePicker({ id: "sc-ship", name: "ship", value: "2026-12-24", label: "Ship on" }),
			),
		),
		specimen(
			"Date range picker",
			["dateRangePicker"],
			field(
				"sc-stay",
				"Stay",
				Ui.dateRangePicker({
					id: "sc-stay",
					startName: "from",
					endName: "to",
					start: "2026-12-20",
					end: "2026-12-27",
					label: "Stay",
				}),
			),
		),
		specimen(
			"Time picker",
			["timePicker"],
			field(
				"sc-at",
				"At",
				Ui.timePicker({ id: "sc-at", name: "at", value: "09:30", stepMinutes: 15 }),
			),
		),
		specimen(
			"Date and time field",
			["dateField"],
			field(
				"sc-due",
				"Due",
				Ui.dateField({ id: "sc-due", name: "due", value: "2026-12-31T17:00", time: true }),
			),
		),
		specimen(
			"Calendar",
			["calendar"],
			Ui.calendar({ name: "day", value: "2026-12-05", label: "Day" }),
		),
		specimen(
			"Range calendar",
			["rangeCalendar"],
			Ui.rangeCalendar({ startName: "out", endName: "back", label: "Trip" }),
		),
	],
};

const files: Section = {
	id: "files",
	title: "Files",
	description: "Dropping files in, and the cards that show them while they upload.",
	specimens: [
		specimen(
			"Dropzone",
			["dropzone"],
			Ui.dropzone({
				name: "invoices",
				accept: ".pdf,image/*",
				multiple: true,
				title: "Drop invoices here",
				description: "PDF or images, up to 10 MB each",
			}),
		),
		specimen(
			"Attachments",
			["attachmentGroup", "attachment"],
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
		),
	],
};

export const formSections = [inputs, choices, dates, files] as const;
