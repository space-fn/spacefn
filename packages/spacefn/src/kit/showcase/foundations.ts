import { html } from "../../html.ts";
import * as Ui from "../html.ts";
import { type Section, specimen } from "./frame.ts";
import { COLOUR_GROUPS } from "./tokens.ts";

const swatches = (names: ReadonlyArray<string>) =>
	html`<div class="sc-swatches">
		${names.map(
			(name) =>
				html`<div class="sc-swatch">
					<div class="sc-swatch-chip" style="background: var(--${name})"></div>
					<code>--${name}</code>
				</div>`,
		)}
	</div>`;

const colours: Section = {
	id: "colours",
	title: "Colours",
	description:
		"The Theme's colour tokens. Each is a light-dark() pair, so it follows the scheme; set any of them in theme.css.",
	specimens: COLOUR_GROUPS.map((group) => specimen(group.title, [], swatches(group.tokens), true)),
};

const typography: Section = {
	id: "typography",
	title: "Typography",
	description: "Prose for long-form text, and the small marks that sit inside it.",
	specimens: [
		specimen(
			"Prose",
			["prose"],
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
		),
		specimen(
			"Docs page",
			["prose"],
			Ui.prose(
				{},
				html`<p>
						A Docs site's pages use the <code>--docs-*</code> tokens: body text,
						<a href="#typography">links</a>, callouts and diagrams.
					</p>
					<blockquote class="callout callout-note">
						<p class="callout-title">Note</p>
						<p>Run <code>space gen</code> after adding a page.</p>
					</blockquote>
					<blockquote class="callout callout-tip">
						<p class="callout-title">Tip</p>
						<p>Number folders to order them.</p>
					</blockquote>
					<blockquote class="callout callout-important">
						<p class="callout-title">Important</p>
						<p>Each page needs a title.</p>
					</blockquote>
					<blockquote class="callout callout-warning">
						<p class="callout-title">Warning</p>
						<p>Links to missing pages fail the build.</p>
					</blockquote>
					<blockquote class="callout callout-caution">
						<p class="callout-title">Caution</p>
						<p>Deleting a page breaks links to it.</p>
					</blockquote>`,
			),
		),
		specimen(
			"Keys and code",
			["kbd", "codeBlock"],
			html`<p class="ui-row">
					Open the palette with ${Ui.kbd({}, "⌘K")} or ${Ui.kbd({}, "Ctrl K")}
				</p>
				${Ui.codeBlock({
					code: 'export const app = App.make({ name: "shop" });',
					language: "ts",
					title: "infra/app.ts",
				})}`,
		),
	],
};

const shape: Section = {
	id: "shape",
	title: "Radius and shadow",
	description: "Corners come from --radius; the shadows lift cards, menus and dialogs.",
	specimens: [
		specimen(
			"Radius",
			[],
			html`<div class="sc-shapes">
				${["sm", "md", "lg", "xl"].map(
					(size) =>
						html`<div class="sc-shape" style="border-radius: var(--radius-${size})">${size}</div>`,
				)}
			</div>`,
		),
		specimen(
			"Shadow",
			[],
			html`<div class="sc-shapes">
				${["sm", "md", "lg"].map(
					(size) =>
						html`<div
							class="sc-shape"
							style="border-radius: var(--radius-md); box-shadow: var(--shadow-${size})"
						>
							${size}
						</div>`,
				)}
			</div>`,
		),
	],
};

const actions: Section = {
	id: "buttons",
	title: "Buttons and toggles",
	description: "Actions people take: buttons in every variant and size, groups, and toggles.",
	specimens: [
		specimen(
			"Variants",
			["button"],
			html`<div class="ui-row" style="flex-wrap: wrap">
				${Ui.button({}, "Default")} ${Ui.button({ variant: "secondary" }, "Secondary")}
				${Ui.button({ variant: "outline" }, "Outline")} ${Ui.button({ variant: "ghost" }, "Ghost")}
				${Ui.button({ variant: "destructive" }, "Delete")} ${Ui.button({ variant: "link" }, "Link")}
			</div>`,
		),
		specimen(
			"Sizes and states",
			["button", "spinner"],
			html`<div class="ui-row" style="flex-wrap: wrap">
				${Ui.button({ size: "sm" }, "Small")} ${Ui.button({}, "Default")}
				${Ui.button({ size: "lg" }, "Large")}
				${Ui.button({ size: "icon", "aria-label": "Add" }, Ui.icon("plus"))}
				${Ui.button({ disabled: true }, Ui.spinner({}), "Saving")}
			</div>`,
		),
		specimen(
			"Button group",
			["buttonGroup"],
			Ui.buttonGroup(
				{},
				html`${Ui.button({ variant: "outline" }, "Day")}${Ui.button({ variant: "outline" }, "Week")}${Ui.button(
					{ variant: "outline" },
					"Month",
				)}`,
			),
		),
		specimen(
			"Toggles",
			["toggle", "toggleGroup"],
			html`<div class="ui-row">
					${Ui.toggle({ pressed: true, "aria-label": "Underline" }, Ui.icon("underline"))}
					${Ui.toggle({ variant: "outline", "aria-label": "Italic" }, Ui.icon("italic"))}
				</div>
				${Ui.toggleGroup(
					{ type: "single", label: "Alignment" },
					html`${Ui.toggle({ variant: "outline", pressed: true, "aria-label": "Left" }, Ui.icon("align-start-vertical"))}
					${Ui.toggle({ variant: "outline", "aria-label": "Center" }, Ui.icon("align-center-vertical"))}
					${Ui.toggle({ variant: "outline", "aria-label": "Right" }, Ui.icon("align-end-vertical"))}`,
				)}`,
		),
		specimen(
			"Copy button",
			["copyButton"],
			html`<div class="ui-row">
				${Ui.copyButton({ value: "sk_live_8f2c", variant: "outline", size: "sm", label: "Copy key" }, "Copy key")}
				${Ui.copyButton({ value: "1Z999AA10123456784", label: "Copy tracking number" })}
			</div>`,
		),
	],
};

export const foundations = [colours, typography, shape] as const;
export const actionSections = [actions] as const;
