/**
 * The showcase's theme editor: a panel docked beside the page, so each change
 * shows on the components as it's made. Presets for the colour, the background
 * tone, the corners and the fonts come first; every colour token can then be
 * fine-tuned with the Kit's own sliders. Save writes the changes into the
 * App's `theme.css` through the dev server; Copy CSS puts them on the clipboard.
 */
import { html, type HtmlValue } from "../../html.ts";
import * as Ui from "../html.ts";
import { COLOUR_GROUPS } from "./tokens.ts";

export const EDITOR_ID = "theme-editor";

/** Where the editor posts its tokens; the dev server writes them into `theme.css`. */
export const THEME_PATH = "/__space/ui/theme";

const ok = (l: number, c = 0, h = 0, alpha?: string) =>
	`oklch(${l} ${l === 1 || alpha ? 0 : c} ${l === 1 || alpha ? 0 : h}${alpha ? ` / ${alpha}` : ""})`;

/** shadcn's neutral lightness for each token, light then dark; strings are white at that alpha. */
const LIGHTNESS: Record<string, readonly [number, number | string]> = {
	background: [1, 0.145],
	foreground: [0.145, 0.985],
	card: [1, 0.205],
	"card-foreground": [0.145, 0.985],
	popover: [1, 0.205],
	"popover-foreground": [0.145, 0.985],
	primary: [0.205, 0.922],
	"primary-foreground": [0.985, 0.205],
	secondary: [0.97, 0.269],
	"secondary-foreground": [0.205, 0.985],
	muted: [0.97, 0.269],
	"muted-foreground": [0.556, 0.708],
	accent: [0.97, 0.269],
	"accent-foreground": [0.205, 0.985],
	border: [0.922, "10%"],
	input: [0.922, "15%"],
	ring: [0.708, 0.556],
	sidebar: [0.985, 0.205],
	"sidebar-foreground": [0.145, 0.985],
	"sidebar-primary": [0.205, 0.922],
	"sidebar-primary-foreground": [0.985, 0.205],
	"sidebar-accent": [0.97, 0.269],
	"sidebar-accent-foreground": [0.205, 0.985],
	"sidebar-border": [0.922, "10%"],
	"sidebar-ring": [0.708, 0.556],
};

type Pair = readonly [string, string];

/** A grey scale tinted with a little chroma `c` at hue `h`, as each token's light and dark value. */
const tone = (c: number, h: number): Record<string, Pair> =>
	Object.fromEntries(
		Object.entries(LIGHTNESS).map(([name, [light, dark]]) => [
			name,
			[ok(light, c, h), typeof dark === "string" ? ok(1, 0, 0, dark) : ok(dark, c, h)],
		]),
	);

const TONES: Record<string, Record<string, Pair>> = {
	Neutral: tone(0, 0),
	Warm: tone(0.006, 56),
	Cool: tone(0.006, 286),
	"Blue-grey": tone(0.02, 257),
};

/** A brand colour at hue `h`: the primary and the tokens that follow it. */
const brand = (h: number, light = 0.55, dark = 0.65, onDark = false): Record<string, Pair> => {
	const primary: Pair = [`oklch(${light} 0.2 ${h})`, `oklch(${dark} 0.19 ${h})`];
	const on = onDark ? `oklch(0.2 0.05 ${h})` : "oklch(0.985 0 0)";
	const fg: Pair = [on, on];
	return {
		primary,
		"primary-foreground": fg,
		ring: primary,
		"sidebar-primary": primary,
		"sidebar-primary-foreground": fg,
		"sidebar-ring": primary,
	};
};

/** The brand colours; "Black & white" keeps the tone's own. */
const COLOURS: Record<string, Record<string, Pair>> = {
	"Black & white": {},
	Blue: brand(262),
	Green: brand(150, 0.6, 0.7),
	Orange: brand(47, 0.65, 0.7),
	Red: brand(25, 0.58, 0.64),
	Rose: brand(16, 0.6, 0.65),
	Violet: brand(293, 0.54, 0.6),
	Yellow: brand(85, 0.8, 0.8, true),
};

const RADII: ReadonlyArray<readonly [string, string]> = [
	["0", "None"],
	["0.3rem", "Small"],
	["0.5rem", "Medium"],
	["0.625rem", "Default"],
	["0.75rem", "Large"],
	["1rem", "Extra large"],
];

/** Font stacks of fonts already on most devices, so nothing is downloaded. */
const FONTS = {
	"font-sans": [
		["system-ui, sans-serif", "System"],
		[
			"Inter, Roboto, 'Helvetica Neue', 'Arial Nova', 'Nimbus Sans', Arial, sans-serif",
			"Neo-grotesque",
		],
		[
			"Seravek, 'Gill Sans Nova', Ubuntu, Calibri, 'DejaVu Sans', source-sans-pro, sans-serif",
			"Humanist",
		],
		["Avenir, Montserrat, Corbel, 'URW Gothic', source-sans-pro, sans-serif", "Geometric"],
		[
			"ui-rounded, 'Hiragino Maru Gothic ProN', Quicksand, Comfortaa, Manjari, 'Arial Rounded MT', Calibri, sans-serif",
			"Rounded",
		],
		["Charter, 'Bitstream Charter', 'Sitka Text', Cambria, serif", "Serif"],
	],
	"font-mono": [
		[
			"ui-monospace, 'Cascadia Code', 'Source Code Pro', Menlo, Consolas, 'DejaVu Sans Mono', monospace",
			"System mono",
		],
		["'Nimbus Mono PS', 'Courier New', monospace", "Typewriter"],
	],
} as const;

/** What each colour token paints, in plain words. */
const NAMES: Record<string, string> = {
	background: "Page background",
	foreground: "Text",
	card: "Cards",
	"card-foreground": "Text on cards",
	popover: "Menus and popovers",
	"popover-foreground": "Text in menus",
	muted: "Quiet backgrounds",
	"muted-foreground": "Quiet text",
	primary: "Main buttons",
	"primary-foreground": "Text on main buttons",
	secondary: "Other buttons",
	"secondary-foreground": "Text on other buttons",
	accent: "Hover highlight",
	"accent-foreground": "Text on hover highlight",
	destructive: "Danger",
	border: "Borders",
	input: "Field borders",
	ring: "Focus ring",
	"chart-1": "Chart colour 1",
	"chart-2": "Chart colour 2",
	"chart-3": "Chart colour 3",
	"chart-4": "Chart colour 4",
	"chart-5": "Chart colour 5",
	sidebar: "Sidebar background",
	"sidebar-foreground": "Sidebar text",
	"sidebar-primary": "Sidebar's current item",
	"sidebar-primary-foreground": "Text on the current item",
	"sidebar-accent": "Sidebar hover",
	"sidebar-accent-foreground": "Text on sidebar hover",
	"sidebar-border": "Sidebar borders",
	"sidebar-ring": "Sidebar focus ring",
	"docs-text": "Docs body text",
	"docs-accent": "Docs links",
	"docs-accent-soft": "Docs current page",
	"docs-note": "Note callouts",
	"docs-tip": "Tip callouts",
	"docs-important": "Important callouts",
	"docs-warning": "Warning callouts",
	"docs-caution": "Caution callouts",
	"docs-diagram-canvas": "Diagram background",
};

const both = ([light, dark]: Pair) => `light-dark(${light}, ${dark})`;

const group = (title: string, hint: string, ...body: ReadonlyArray<HtmlValue>) =>
	html`<section class="sc-editor-group" aria-label="${title}">
		<div class="sc-editor-heading">
			<h3>${title}</h3>
			<p>${hint}</p>
		</div>
		${body}
	</section>`;

const choices = (label: string, items: ReadonlyArray<HtmlValue>) =>
	html`<div class="sc-editor-choices" role="group" aria-label="${label}">${items}</div>`;

const choice = (kind: string, value: string, body: HtmlValue, label?: string) =>
	html`<button
		type="button"
		class="sc-editor-choice"
		data-${kind}="${value}"
		aria-pressed="false"
		${label ? html`aria-label="${label}"` : ""}
	>
		${body}
	</button>`;

const tokenRow = (name: string) =>
	html`<li>
		<button type="button" class="sc-editor-token" data-token="${name}" aria-expanded="false">
			<span class="sc-editor-swatch" style="background: var(--${name})"></span>
			<span class="sc-editor-token-name">${NAMES[name] ?? name}</span>
			<code>--${name}</code>
		</button>
	</li>`;

const slider = (part: string, label: string, max: number, step: number) =>
	html`<label class="sc-editor-slider">
		<span>${label}</span>
		${Ui.slider({ min: 0, max, step, label, "data-part": part })}
		<output data-out="${part}"></output>
	</label>`;

/** The sliders a group's Custom choice opens. */
const custom = (kind: string, body: HtmlValue) =>
	html`<div class="sc-editor-custom" data-custom="${kind}" hidden>${body}</div>`;

const customChoice = (kind: string) => choice(kind, "custom", html`${Ui.icon("pipette")} Custom`);

const cssField = html`<label class="sc-editor-slider">
	<span>Any CSS colour</span>
	${Ui.input({ "data-part": "css", spellcheck: "false", autocomplete: "off" })}
</label>`;

/** The picker that opens under the token being fine-tuned. */
const picker = html`<div class="sc-editor-picker" hidden>
	${slider("l", "Lightness", 1, 0.005)} ${slider("c", "Colourfulness", 0.37, 0.005)}
	${slider("h", "Hue", 360, 1)} ${cssField}
	<p class="sc-editor-note" data-scheme-note></p>
</div>`;

/** The top bar's button that opens the panel. */
export const themeEditorButton = () =>
	Ui.button(
		{
			variant: "outline",
			size: "sm",
			"data-editor": "toggle",
			"aria-expanded": "false",
			"aria-controls": EDITOR_ID,
		},
		html`${Ui.icon("palette")} Customize`,
	);

/** The panel itself, docked at the page's right. */
export const themeEditor = () =>
	html`<aside class="sc-editor" id="${EDITOR_ID}" aria-labelledby="sc-editor-title" hidden>
		<header class="sc-editor-head">
			<div>
				<h2 id="sc-editor-title">Theme</h2>
				<p>Changes show on this page as you make them. Save writes them to your theme.css.</p>
			</div>
			${Ui.button(
				{
					variant: "ghost",
					size: "icon",
					"data-editor": "close",
					"aria-label": "Close the theme panel",
				},
				Ui.icon("x"),
			)}
		</header>
		<div class="sc-editor-body">
			${group(
				"Preview",
				"Light and dark each have their own colours. Fine-tuning changes the one shown.",
				choices("Preview", [
					choice("preview", "light", html`${Ui.icon("sun")} Light`),
					choice("preview", "dark", html`${Ui.icon("moon")} Dark`),
				]),
			)}
			${group(
				"Colour",
				"Main buttons, links and focus rings.",
				choices(
					"Colour",
					Object.entries(COLOURS)
						.map(([name, tokens]) =>
							choice(
								"colour",
								name,
								html`<span
										class="sc-editor-dot"
										style="background: ${tokens.primary ? both(tokens.primary) : "light-dark(oklch(0.205 0 0), oklch(0.922 0 0))"}"
									></span
									>${name}`,
							),
						)
						.concat(customChoice("colour")),
				),
				custom(
					"colour",
					html`${slider("h", "Hue", 360, 1)} ${slider("c", "Colourfulness", 0.3, 0.005)}
						${slider("l", "Lightness", 1, 0.005)} ${cssField}
						<p class="sc-editor-note">Dark mode takes a slightly lighter shade.</p>`,
				),
			)}
			${group(
				"Background tone",
				"The greys of pages, cards, borders and quiet text.",
				choices(
					"Background tone",
					Object.entries(TONES)
						.map(([name, tokens]) =>
							choice(
								"tone",
								name,
								html`<span class="sc-editor-stripes" aria-hidden="true"
										><i style="background: ${both(tokens.background!)}"></i
										><i style="background: ${both(tokens.muted!)}"></i
										><i style="background: ${both(tokens["muted-foreground"]!)}"></i
										><i style="background: ${both(tokens.foreground!)}"></i></span
									>${name}`,
							),
						)
						.concat(customChoice("tone")),
				),
				custom(
					"tone",
					html`${slider("h", "Hue", 360, 1)} ${slider("c", "Tint", 0.05, 0.001)}
						<p class="sc-editor-note">A little tint goes a long way; dark mode keeps it too.</p>`,
				),
			)}
			${group(
				"Corners",
				"How round buttons, fields and cards are.",
				choices(
					"Corners",
					RADII.map(([radius, name]) =>
						choice(
							"radius",
							radius,
							html`<span
									class="sc-editor-corner"
									style="border-start-start-radius: calc(${radius} * 1.6)"
								></span
								>${name}`,
						),
					).concat(customChoice("radius")),
				),
				custom("radius", slider("r", "Roundness", 2, 0.025)),
			)}
			${group(
				"Fonts",
				"Fonts already on your readers' devices, so nothing extra loads.",
				html`<div class="sc-editor-fonts">
					${(["font-sans", "font-mono"] as const).map(
						(name) =>
							html`<label class="sc-editor-slider">
								<span>${name === "font-sans" ? "Text" : "Code"}</span>
								${Ui.select({
									options: [
										{ value: "", label: "As in your theme" },
										...FONTS[name].map(([value, label]) => ({ value, label })),
									],
									value: "",
									"data-font": name,
								})}
							</label>`,
					)}
				</div>`,
			)}
			<details class="sc-editor-fine">
				<summary>
					${Ui.icon("sliders-horizontal")}
					<span>
						<strong>Fine-tune colours</strong>
						<small>Change any single colour the presets set.</small>
					</span>
					${Ui.icon("chevron-down")}
				</summary>
				${COLOUR_GROUPS.map(
					(g) =>
						html`<div class="sc-editor-tokens">
							<h4>${g.title}</h4>
							<ul>
								${g.tokens.map(tokenRow)}
							</ul>
						</div>`,
				)}
				${picker}
			</details>
		</div>
		<footer class="sc-editor-foot">
			<p class="sc-editor-status" aria-live="polite" data-status>No changes yet</p>
			<div class="sc-editor-actions">
				${Ui.button({ variant: "ghost", size: "sm", "data-editor": "copy", disabled: true }, html`${Ui.icon("copy")} Copy CSS`)}
				${Ui.button({ variant: "outline", size: "sm", "data-editor": "discard", disabled: true }, html`${Ui.icon("rotate-ccw")} Discard`)}
				${Ui.button({ size: "sm", "data-editor": "save", disabled: true }, html`${Ui.icon("save")} Save`)}
			</div>
		</footer>
	</aside>`;

export const EDITOR_STYLE = `
.sc[data-editing] { grid-template-columns: 15rem minmax(0, 1fr) 24rem; }
.sc-editor { position: fixed; inset-block: 3.25rem 0; inset-inline-end: 0; z-index: 20; inline-size: 24rem; box-sizing: border-box;
	display: grid; grid-template-rows: auto minmax(0, 1fr) auto; background: var(--background); color: var(--foreground);
	border-inline-start: 1px solid var(--border); font-family: var(--font-sans); }
.sc-editor[hidden] { display: none; }
.sc-editor-head { display: flex; align-items: start; gap: 0.75rem; padding: 1rem 1rem 0.75rem 1.25rem; border-block-end: 1px solid var(--border); }
.sc-editor-head h2 { margin: 0; font-size: 1rem; font-weight: 600; }
.sc-editor-head p, .sc-editor-heading p, .sc-editor-note { margin: 0.125rem 0 0; font-size: 0.8125rem; color: var(--muted-foreground); line-height: 1.4; }
.sc-editor-body { overflow-y: auto; display: grid; align-content: start; gap: 1.5rem; padding: 1.25rem; }
.sc-editor-group { display: grid; gap: 0.625rem; }
.sc-editor-heading h3 { margin: 0; font-size: 0.875rem; font-weight: 600; }
.sc-editor-choices { display: grid; grid-template-columns: repeat(auto-fill, minmax(6.5rem, 1fr)); gap: 0.375rem; }
.sc-editor-choice { display: flex; align-items: center; gap: 0.5rem; min-block-size: 2.25rem; padding: 0.375rem 0.625rem; box-sizing: border-box;
	border: 1px solid var(--border); border-radius: calc(var(--radius) - 2px); background: transparent; color: inherit;
	font: inherit; font-size: 0.8125rem; text-align: start; cursor: pointer; }
.sc-editor-choice:hover { background: var(--accent); }
.sc-editor-choice:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
.sc-editor-choice[aria-pressed="true"] { border-color: var(--foreground); box-shadow: inset 0 0 0 1px var(--foreground); }
.sc-editor-choice .ui-icon { inline-size: 1rem; block-size: 1rem; }
.sc-editor-dot { flex: none; inline-size: 1rem; block-size: 1rem; border-radius: 999px; box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--foreground) 15%, transparent); }
.sc-editor-stripes { display: flex; flex: none; inline-size: 1.5rem; block-size: 1rem; border-radius: 0.25rem; overflow: hidden; border: 1px solid var(--border); }
.sc-editor-stripes i { flex: 1; }
.sc-editor-corner { flex: none; inline-size: 0.875rem; block-size: 0.875rem; border-block-start: 2px solid currentColor; border-inline-start: 2px solid currentColor; }
.sc-editor-fonts { display: grid; gap: 0.625rem; }
.sc-editor-slider { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr) auto; align-items: center; gap: 0.625rem; font-size: 0.8125rem; }
.sc-editor-slider .ui-input, .sc-editor-slider .ui-select { grid-column: 2 / -1; min-inline-size: 0; }
.sc-editor-slider output { min-inline-size: 2.75rem; text-align: end; font-family: var(--font-mono); font-size: 0.75rem; color: var(--muted-foreground); }
.sc-editor-fine { border-block-start: 1px solid var(--border); padding-block-start: 1rem; }
.sc-editor-fine summary { display: flex; align-items: center; gap: 0.75rem; cursor: pointer; list-style: none; }
.sc-editor-fine summary::-webkit-details-marker { display: none; }
.sc-editor-fine summary > span { display: grid; flex: 1; }
.sc-editor-fine summary strong { font-size: 0.875rem; }
.sc-editor-fine summary small { font-size: 0.8125rem; color: var(--muted-foreground); }
.sc-editor-fine summary .ui-icon { inline-size: 1rem; block-size: 1rem; color: var(--muted-foreground); transition: rotate 0.2s; }
.sc-editor-fine[open] summary > .ui-icon:last-child { rotate: 180deg; }
.sc-editor-tokens h4 { margin: 1.25rem 0 0.25rem; font-size: 0.75rem; font-weight: 500; color: var(--muted-foreground); text-transform: uppercase; letter-spacing: 0.04em; }
.sc-editor-tokens ul { list-style: none; margin: 0; padding: 0; }
.sc-editor-token { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 0.625rem; inline-size: 100%;
	padding: 0.375rem 0.5rem; margin-inline: -0.5rem; box-sizing: content-box; border: 0; border-radius: calc(var(--radius) - 2px);
	background: transparent; color: inherit; font: inherit; font-size: 0.8125rem; text-align: start; cursor: pointer; }
.sc-editor-token:hover, .sc-editor-token[aria-expanded="true"] { background: var(--accent); }
.sc-editor-token:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
.sc-editor-token code { font-size: 0.6875rem; color: var(--muted-foreground); }
.sc-editor-swatch { inline-size: 1.25rem; block-size: 1.25rem; border-radius: 0.25rem; box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--foreground) 20%, transparent); }
.sc-editor-picker, .sc-editor-custom { display: grid; gap: 0.625rem; margin: 0.25rem 0 0.75rem; padding: 0.75rem; border: 1px solid var(--border); border-radius: var(--radius); }
.sc-editor-custom { margin: 0; }
:is(.sc-editor-picker, .sc-editor-custom)[hidden] { display: none; }
:is(.sc-editor-picker, .sc-editor-custom) .ui-slider[style*="--track"]::-webkit-slider-runnable-track { background: var(--track); block-size: 0.625rem; }
:is(.sc-editor-picker, .sc-editor-custom) .ui-slider[style*="--track"]::-webkit-slider-thumb { margin-block-start: calc((0.625rem - var(--thumb)) / 2); }
:is(.sc-editor-picker, .sc-editor-custom) .ui-slider[style*="--track"]::-moz-range-track { background: var(--track); block-size: 0.625rem; }
:is(.sc-editor-picker, .sc-editor-custom) .ui-slider[style*="--track"]::-moz-range-progress { background: transparent; }
:is(.sc-editor-picker, .sc-editor-custom) .ui-input { font-family: var(--font-mono); font-size: 0.75rem; }
.sc-editor-foot { display: grid; gap: 0.5rem; padding: 0.75rem 1.25rem; border-block-start: 1px solid var(--border); }
.sc-editor-status { margin: 0; font-size: 0.8125rem; color: var(--muted-foreground); }
.sc-editor-actions { display: flex; gap: 0.5rem; }
.sc-editor-actions [data-editor="save"] { margin-inline-start: auto; }
@media (max-width: 56rem) {
	.sc[data-editing] { grid-template-columns: minmax(0, 1fr); }
	.sc-editor { inline-size: 100%; border-inline-start: 0; }
}
`;

/** The editor's client side: reads the tokens as the page has them, previews, copies and saves. */
export const EDITOR_SCRIPT = `
const RADII = ${JSON.stringify(RADII.map(([r]) => r))};
const PRESETS = ${JSON.stringify({ tones: TONES, colours: COLOURS, lightness: LIGHTNESS })};
const editor = document.getElementById(${JSON.stringify(EDITOR_ID)});
const opener = document.querySelector('[data-editor="toggle"]');
const frame = document.querySelector(".sc");
const root = document.documentElement;
const status = editor.querySelector("[data-status]");
const pick = editor.querySelector(".sc-editor-picker");
const read = (name) => getComputedStyle(root).getPropertyValue("--" + name).trim();
const squash = (value) => value.replace(/\\s+/g, "");
const both = ([light, dark]) => "light-dark(" + light + ", " + dark + ")";
// light-dark(a, b) as [a, b], split at its top-level comma; any other value is both.
const pair = (value) => {
	const m = /^light-dark\\(([\\s\\S]*)\\)$/.exec(value);
	if (!m) return [value, value];
	let depth = 0;
	for (let i = 0; i < m[1].length; i++) {
		const c = m[1][i];
		if (c === "(") depth++;
		else if (c === ")") depth--;
		else if (c === "," && depth === 0) return [m[1].slice(0, i).trim(), m[1].slice(i + 1).trim()];
	}
	return [value, value];
};
const tokens = [...editor.querySelectorAll("[data-token]")].map((t) => t.dataset.token);
const names = [...tokens, "font-sans", "font-mono", "radius"];
let saved = {};
const values = {};
let tone = null;
let savedFile = null;

// The scheme on show, and the buttons that pick it.
const scheme = () => {
	const pinned = document.querySelector('meta[name="color-scheme"]')?.content;
	return pinned === "light" || pinned === "dark" ? pinned : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
};
const box = (kind) => editor.querySelector('[data-custom="' + kind + '"]');
const pressed = (kind) => editor.querySelector("[data-" + kind + '][aria-pressed="true"]')?.dataset[kind];
const press = (kind, value) => {
	for (const b of editor.querySelectorAll("[data-" + kind + "]")) b.setAttribute("aria-pressed", String(b.dataset[kind] === value));
};
const syncScheme = () => {
	press("preview", scheme());
	if (current) openPicker(current);
};
new MutationObserver(syncScheme).observe(document.head, { childList: true, subtree: true, attributes: true });
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", syncScheme);

// Which presets the values match, so the panel shows where the theme stands.
const matches = (preset) => Object.entries(preset).every(([n, p]) => squash(values[n]) === squash(both(p)));
const syncPresets = () => {
	press("radius", RADII.includes(values.radius) ? values.radius : "custom");
	const colour = Object.entries(PRESETS.colours).find(([, p]) => Object.keys(p).length && matches(p));
	const t = Object.entries(PRESETS.tones).find(([, p]) => matches(Object.fromEntries(Object.entries(p).filter(([n]) => !(n in PRESETS.colours.Blue)))));
	press("tone", t?.[0] ?? "custom");
	press("colour", colour?.[0] ?? (Object.values(PRESETS.tones).some((p) => squash(values.primary) === squash(both(p.primary))) ? "Black & white" : "custom"));
	for (const select of editor.querySelectorAll("[data-font]")) {
		const name = select.dataset.font;
		select.value = [...select.options].some((o) => o.value === values[name]) ? values[name] : "";
	}
};

const set = (name, value) => {
	values[name] = value;
	if (value === saved[name]) root.style.removeProperty("--" + name);
	else root.style.setProperty("--" + name, value);
};
const changed = () => Object.fromEntries(names.filter((n) => values[n] !== saved[n]).map((n) => [n, values[n]]));
const update = () => {
	const count = Object.keys(changed()).length;
	status.textContent = count
		? count + (count === 1 ? " change" : " changes") + " not saved"
		: savedFile ? "Saved to " + savedFile : "No changes yet";
	for (const b of editor.querySelectorAll('[data-editor="copy"], [data-editor="discard"], [data-editor="save"]')) b.disabled = count === 0;
};
const apply = (preset) => {
	for (const [name, p] of Object.entries(preset)) set(name, both(p));
};
const load = () => {
	for (const name of names) values[name] = saved[name] = read(name);
	press("preview", scheme());
	syncPresets();
	update();
};

// The fine-tune picker: one token at a time, in the scheme on show.
let current = null;
const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toOklch = (css) => {
	const m = /^oklch\\(\\s*([\\d.]+)(%?)\\s+([\\d.]+)\\s+([\\d.]+)(?:deg)?\\s*(?:\\/\\s*([\\d.]+%?))?\\s*\\)$/i.exec(css);
	if (m) return { l: +m[1] / (m[2] ? 100 : 1), c: +m[3], h: +m[4], a: m[5] ?? null };
	probe.clearRect(0, 0, 1, 1);
	probe.fillStyle = "#000";
	probe.fillStyle = css;
	probe.fillRect(0, 0, 1, 1);
	const [r, g, b, alpha] = probe.getImageData(0, 0, 1, 1).data;
	const [R, G, B] = [r, g, b].map((v) => lin(v / 255));
	const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
	const mm = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
	const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
	const A = 1.9779984951 * l - 2.428592205 * mm + 0.4505937099 * s;
	const Bb = 0.0259040371 * l + 0.7827717662 * mm - 0.808675766 * s;
	const C = Math.hypot(A, Bb);
	return {
		l: 0.2104542553 * l + 0.793617785 * mm - 0.0040720468 * s,
		c: C < 0.0005 ? 0 : C,
		h: C < 0.0005 ? 0 : (Math.atan2(Bb, A) * 180 / Math.PI + 360) % 360,
		a: alpha < 255 ? Math.round((alpha / 255) * 100) + "%" : null,
	};
};
// A value the canvas can't read, such as color-mix() of other tokens, as the colour it computes to.
const sample = document.createElement("span");
sample.hidden = true;
editor.append(sample);
const resolve = (css, which = scheme()) => {
	if (!/var\\(|color-mix\\(|light-dark\\(/i.test(css)) return css;
	sample.style.colorScheme = which;
	sample.style.color = css;
	return getComputedStyle(sample).color;
};
const round = (v, d) => +v.toFixed(d);
const fromOklch = ({ l, c, h, a }) => "oklch(" + round(l, 3) + " " + round(c, 3) + " " + round(h, 1) + (a ? " / " + a : "") + ")";
const part = (name) => pick.querySelector('[data-part="' + name + '"]');
// Paints each slider's track in \`at\` with the colours it runs through, and shows the values.
const paintTracks = (at, { l, c, h }, top = 0.37) => {
	const hues = Array.from({ length: 13 }, (_, i) => "oklch(" + l + " " + Math.max(c, 0.04) + " " + i * 30 + ")").join(", ");
	const track = (p, value) => at.querySelector('[data-part="' + p + '"]')?.style.setProperty("--track", "linear-gradient(to right, " + value + ")");
	track("l", "oklch(0 " + c + " " + h + "), oklch(1 " + c + " " + h + ")");
	track("c", "oklch(" + l + " 0 " + h + "), oklch(" + l + " " + top + " " + h + ")");
	track("h", hues);
};
const show = (at, outs) => {
	for (const [k, v] of Object.entries(outs)) at.querySelector('[data-out="' + k + '"]').textContent = v;
};
const showLch = (at, o) => show(at, { l: round(o.l, 3), c: round(o.c, 3), h: Math.round(o.h) });
const half = () => (scheme() === "light" ? 0 : 1);
const openPicker = (button) => {
	current = button;
	for (const t of editor.querySelectorAll("[data-token]")) t.setAttribute("aria-expanded", String(t === button));
	button.closest("li").after(pick);
	pick.hidden = false;
	const colour = resolve(pair(values[button.dataset.token])[half()]);
	const o = toOklch(colour);
	part("l").value = o.l;
	part("c").value = o.c;
	part("h").value = o.h;
	part("css").value = colour;
	part("css").removeAttribute("aria-invalid");
	pick.querySelector("[data-scheme-note]").textContent = "Changes the " + scheme() + " colour. Switch Preview to change the other.";
	paintTracks(pick, o);
	showLch(pick, o);
};
const closePicker = () => {
	current?.setAttribute("aria-expanded", "false");
	current = null;
	pick.hidden = true;
};
const setHalf = (colour) => {
	const name = current.dataset.token;
	// Both halves as plain colours, so the saved value doesn't carry the tokens it was mixed from.
	const p = pair(values[name]).map((c, i) => resolve(c, i ? "dark" : "light"));
	p[half()] = colour;
	set(name, both(p));
	syncPresets();
	update();
};

// Custom colour, tone and corners, made from their sliders as the presets are.
const okc = (l, c, h, alpha) =>
	"oklch(" + l + " " + (l === 1 || alpha ? 0 : c) + " " + (l === 1 || alpha ? 0 : h) + (alpha ? " / " + alpha : "") + ")";
const toneOf = (c, h) =>
	Object.fromEntries(Object.entries(PRESETS.lightness).map(([name, [light, dark]]) =>
		[name, [okc(light, c, h), typeof dark === "string" ? okc(1, 0, 0, dark) : okc(dark, c, h)]]));
const brandOf = (l, c, h) => {
	const dark = round(Math.min(l + 0.1, 0.92), 3);
	const on = (lightness) => (lightness >= 0.72 ? "oklch(0.2 0.05 " + h + ")" : "oklch(0.985 0 0)");
	const primary = [okc(l, c, h), okc(dark, round(c * 0.95, 3), h)];
	const fg = [on(l), on(dark)];
	return { primary, "primary-foreground": fg, ring: primary, "sidebar-primary": primary, "sidebar-primary-foreground": fg, "sidebar-ring": primary };
};
const slid = (kind, p) => +box(kind).querySelector('[data-part="' + p + '"]').value;
const customColour = () => brandOf(slid("colour", "l"), slid("colour", "c"), slid("colour", "h"));
const customTone = () => toneOf(slid("tone", "c"), slid("tone", "h"));
const toneTokens = () => (tone === "custom" ? customTone() : PRESETS.tones[tone]);
const paintBox = (kind) => {
	const at = box(kind);
	if (kind === "colour") {
		const o = { l: slid(kind, "l"), c: slid(kind, "c"), h: slid(kind, "h") };
		paintTracks(at, o, 0.3);
		showLch(at, o);
	} else if (kind === "tone") {
		const [c, h] = [slid(kind, "c"), slid(kind, "h")];
		paintTracks(at, { l: 0.7, c: Math.max(c * 3, 0.04), h }, 0.15);
		show(at, { c: round(c, 3), h: Math.round(h) });
	} else show(at, { r: slid(kind, "r") + "rem" });
};
// Sets a box's sliders from the value the page has now.
const fillBox = (kind) => {
	const at = box(kind);
	const put = (p, v) => (at.querySelector('[data-part="' + p + '"]').value = v);
	if (kind === "colour") {
		const light = pair(values.primary)[0];
		// A grey primary has no hue to turn, so start from a colourful one.
		const grey = toOklch(light);
		const o = grey.c < 0.02 ? { l: 0.55, c: 0.2, h: grey.h || 262 } : grey;
		for (const k of ["l", "c", "h"]) put(k, o[k]);
		put("css", o === grey ? light : okc(o.l, o.c, o.h));
	} else if (kind === "tone") {
		const o = toOklch(pair(values.muted)[0]);
		put("h", o.h);
		put("c", o.c);
	} else {
		const m = /^([\\d.]+)(rem|px)?$/.exec(values.radius);
		put("r", m ? +m[1] / (m[2] === "px" ? 16 : 1) : 0.625);
	}
	paintBox(kind);
};
const applyColour = (colour) => {
	if (colour === "custom") apply(customColour());
	else if (Object.keys(PRESETS.colours[colour]).length) apply(PRESETS.colours[colour]);
	else for (const name of Object.keys(PRESETS.colours.Blue)) set(name, tone ? both(toneTokens()[name]) : saved[name]);
};
const onCustom = (kind, field) => {
	const at = box(kind);
	if (field.dataset.part === "css") {
		const valid = CSS.supports("color", field.value.trim());
		field.setAttribute("aria-invalid", String(!valid));
		if (!valid) return;
		const o = toOklch(field.value.trim());
		for (const k of ["l", "c", "h"]) at.querySelector('[data-part="' + k + '"]').value = o[k];
	} else if (kind === "colour") {
		const css = at.querySelector('[data-part="css"]');
		css.value = okc(slid(kind, "l"), slid(kind, "c"), slid(kind, "h"));
		css.removeAttribute("aria-invalid");
	}
	paintBox(kind);
	if (kind === "radius") set("radius", slid(kind, "r") + "rem");
	else if (kind === "colour") apply(customColour());
	else {
		tone = "custom";
		apply(customTone());
		const colour = pressed("colour");
		if (colour) applyColour(colour);
	}
	syncPresets();
	press(kind, "custom");
	if (current) openPicker(current);
	update();
};

const open = (show) => {
	editor.hidden = !show;
	opener.setAttribute("aria-expanded", String(show));
	frame.toggleAttribute("data-editing", show);
	if (show) editor.querySelector(".sc-editor-body button").focus();
};
opener.addEventListener("click", () => open(editor.hidden));

editor.addEventListener("click", (event) => {
	const t = event.target.closest("[data-preview], [data-colour], [data-tone], [data-radius], [data-token], [data-editor]");
	if (!t || t.disabled) return;
	if (t.dataset.preview) return applyScheme(t.dataset.preview);
	if (t.dataset.token) return current === t ? closePicker() : openPicker(t);
	const kind = ["colour", "tone", "radius"].find((k) => t.dataset[k]);
	if (kind) box(kind).hidden = t.dataset[kind] !== "custom";
	if (kind && t.dataset[kind] === "custom") {
		fillBox(kind);
		return press(kind, "custom");
	}
	if (t.dataset.tone) {
		tone = t.dataset.tone;
		const colour = pressed("colour");
		apply(PRESETS.tones[tone]);
		if (colour) applyColour(colour);
	} else if (t.dataset.colour) applyColour(t.dataset.colour);
	else if (t.dataset.radius) set("radius", t.dataset.radius);
	else if (t.dataset.editor === "close") {
		open(false);
		return opener.focus();
	} else if (t.dataset.editor === "discard") {
		for (const name of names) set(name, saved[name]);
		for (const b of editor.querySelectorAll("[data-custom]")) b.hidden = true;
		tone = null;
	} else if (t.dataset.editor === "copy") return copy();
	else if (t.dataset.editor === "save") return save(t);
	syncPresets();
	if (t.dataset.colour) press("colour", t.dataset.colour);
	if (current) openPicker(current);
	update();
});
editor.addEventListener("input", (event) => {
	const field = event.target;
	const custom = field.closest("[data-custom]");
	if (custom) return onCustom(custom.dataset.custom, field);
	if (!current || !pick.contains(field)) return;
	if (field.dataset.part === "css") {
		const valid = CSS.supports("color", field.value.trim());
		field.setAttribute("aria-invalid", String(!valid));
		if (!valid) return;
		setHalf(field.value.trim());
		const o = toOklch(field.value.trim());
		for (const k of ["l", "c", "h"]) part(k).value = o[k];
		paintTracks(pick, o);
		return showLch(pick, o);
	}
	const old = toOklch(pair(values[current.dataset.token])[half()]);
	const o = { l: +part("l").value, c: +part("c").value, h: +part("h").value, a: old.a };
	const colour = fromOklch(o);
	part("css").value = colour;
	part("css").removeAttribute("aria-invalid");
	paintTracks(pick, o);
	showLch(pick, o);
	setHalf(colour);
});
editor.addEventListener("change", (event) => {
	const select = event.target.closest("[data-font]");
	if (!select) return;
	set(select.dataset.font, select.value || saved[select.dataset.font]);
	update();
});

const copy = () => {
	const css = ":root {\\n" + Object.entries(changed()).map(([n, v]) => "\\t--" + n + ": " + v + ";").join("\\n") + "\\n}\\n";
	navigator.clipboard.writeText(css).then(
		() => toast({ title: "Copied", description: "Paste it into your theme.css.", variant: "success" }),
		() => toast({ title: "Couldn't copy", variant: "destructive" }),
	);
};
const save = async (button) => {
	button.disabled = true;
	try {
		const res = await fetch(${JSON.stringify(THEME_PATH)}, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ tokens: changed() }),
		});
		const body = await res.json();
		if (!res.ok) throw new Error(body.error);
		saved = { ...values };
		savedFile = body.file;
		toast({ title: (body.created ? "Made " : "Saved to ") + body.file, variant: "success" });
	} catch (error) {
		toast({ title: "Couldn't save", description: String(error.message ?? error), variant: "destructive" });
	}
	update();
};
if (document.readyState === "complete") load();
else addEventListener("load", load);
`;
