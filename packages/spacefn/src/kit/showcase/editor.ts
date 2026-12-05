/**
 * The showcase's theme editor: a sheet of presets, the radius, the fonts and
 * every colour token as a light and a dark value. Changes show on the page as
 * they are made; Save writes them into the App's `theme.css` through the dev
 * server, and Copy CSS puts them on the clipboard instead.
 */
import { html } from "../../html.ts";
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

/** A grey scale tinted with a little chroma `c` at hue `h`, as each token's light and dark value. */
const base = (c: number, h: number) =>
	Object.fromEntries(
		Object.entries(LIGHTNESS).map(([name, [light, dark]]) => [
			name,
			[ok(light, c, h), typeof dark === "string" ? ok(1, 0, 0, dark) : ok(dark, c, h)],
		]),
	);

const BASES = {
	Neutral: base(0, 0),
	Stone: base(0.006, 56),
	Zinc: base(0.006, 286),
	Slate: base(0.02, 257),
};

/** A brand colour at hue `h`: the primary and the tokens that follow it. */
const brand = (h: number, light = 0.55, dark = 0.65, onDark = false) => {
	const primary = [`oklch(${light} 0.2 ${h})`, `oklch(${dark} 0.19 ${h})`];
	const on = onDark ? `oklch(0.2 0.05 ${h})` : "oklch(0.985 0 0)";
	const fg = [on, on];
	return {
		primary,
		"primary-foreground": fg,
		ring: primary,
		"sidebar-primary": primary,
		"sidebar-primary-foreground": fg,
		"sidebar-ring": primary,
	};
};

const ACCENTS: Record<string, { readonly dot: string; readonly tokens: object }> = {
	Default: { dot: "var(--foreground)", tokens: {} },
	Blue: { dot: "oklch(0.55 0.2 262)", tokens: brand(262) },
	Green: { dot: "oklch(0.6 0.17 150)", tokens: brand(150, 0.6, 0.7) },
	Orange: { dot: "oklch(0.65 0.2 47)", tokens: brand(47, 0.65, 0.7) },
	Red: { dot: "oklch(0.58 0.22 25)", tokens: brand(25, 0.58, 0.64) },
	Rose: { dot: "oklch(0.6 0.22 16)", tokens: brand(16, 0.6, 0.65) },
	Violet: { dot: "oklch(0.54 0.25 293)", tokens: brand(293, 0.54, 0.6) },
	Yellow: { dot: "oklch(0.8 0.17 85)", tokens: brand(85, 0.8, 0.8, true) },
};

const RADII = ["0", "0.3rem", "0.5rem", "0.625rem", "0.75rem", "1rem"];

const choices = (label: string, kind: string, items: ReadonlyArray<readonly [string, unknown]>) =>
	html`<div class="sc-editor-choice">
		<span class="sc-editor-label">${label}</span>
		${Ui.toggleGroup(
			{ type: "single", label },
			html`${items.map(([value, body]) =>
				Ui.toggle({ variant: "outline", size: "sm", [`data-${kind}`]: value }, body as string),
			)}`,
		)}
	</div>`;

const colourRow = (name: string) =>
	html`<div class="sc-editor-row" data-token="${name}">
		<div class="sc-editor-name">
			<span class="sc-editor-chip" aria-hidden="true"><i></i><i></i></span>
			<code>--${name}</code>
		</div>
		${Ui.input({ "aria-label": `--${name}, light`, "data-scheme": "light", spellcheck: "false" })}
		${Ui.input({ "aria-label": `--${name}, dark`, "data-scheme": "dark", spellcheck: "false" })}
	</div>`;

/** The top bar's button and the sheet it opens. */
export const themeEditor = () =>
	html`${Ui.button(
		{ variant: "outline", size: "sm", ...Ui.openDialog(EDITOR_ID) },
		html`${Ui.icon("palette")} Customize`,
	)}
	${Ui.sheet(
		{
			id: EDITOR_ID,
			title: "Customize theme",
			description: "Changes show at once. Save writes them into your theme.css.",
			class: "sc-editor",
		},
		html`<div class="sc-editor-body">
				${choices(
					"Base",
					"base",
					Object.keys(BASES).map((name) => [name, name]),
				)}
				${choices(
					"Accent",
					"accent",
					Object.entries(ACCENTS).map(([name, { dot }]) => [
						name,
						html`<span class="sc-editor-dot" style="background: ${dot}"></span>${name}`,
					]),
				)}
				${choices(
					"Radius",
					"radius",
					RADII.map((r) => [r, r === "0" ? "0" : r.replace("rem", "")]),
				)}
				${Ui.field(
					{},
					html`${Ui.fieldLabel({ for: "sc-editor-font-sans" }, "Sans font")}
					${Ui.input({ id: "sc-editor-font-sans", "data-font": "font-sans", spellcheck: "false" })}`,
				)}
				${Ui.field(
					{},
					html`${Ui.fieldLabel({ for: "sc-editor-font-mono" }, "Mono font")}
					${Ui.input({ id: "sc-editor-font-mono", "data-font": "font-mono", spellcheck: "false" })}`,
				)}
				${COLOUR_GROUPS.map(
					(group) =>
						html`<fieldset class="sc-editor-group">
							<legend>${group.title}</legend>
							<div class="sc-editor-heads" aria-hidden="true">
								<span></span><span>Light</span><span>Dark</span>
							</div>
							${group.tokens.map(colourRow)}
						</fieldset>`,
				)}
			</div>
			${Ui.dialogFooter(
				{},
				html`${Ui.button({ variant: "ghost", "data-editor": "reset" }, html`${Ui.icon("rotate-ccw")} Reset`)}
				${Ui.button({ variant: "outline", "data-editor": "copy" }, html`${Ui.icon("copy")} Copy CSS`)}
				${Ui.button({ "data-editor": "save" }, html`${Ui.icon("save")} Save to theme.css`)}`,
			)}`,
	)}`;

export const EDITOR_STYLE = `
.sc-editor { inline-size: min(42rem, 100%) !important; }
.sc-editor-body { display: grid; gap: 1.25rem; overflow-y: auto; padding-block-end: 1rem; }
.sc-editor-choice { display: grid; gap: 0.5rem; }
.sc-editor-choice .ui-toggle-group { flex-wrap: wrap; }
.sc-editor-label, .sc-editor-group legend { font-size: 0.875rem; font-weight: 500; }
.sc-editor-dot { display: inline-block; inline-size: 0.75rem; block-size: 0.75rem; border-radius: 999px; }
.sc-editor-group { display: grid; gap: 0.375rem; border: 0; padding: 0; margin: 0; }
.sc-editor-group legend { margin-block-end: 0.5rem; }
.sc-editor-heads, .sc-editor-row { display: grid; grid-template-columns: 11rem 1fr 1fr; gap: 0.5rem; align-items: center; }
.sc-editor-heads { font-size: 0.75rem; color: var(--muted-foreground); }
.sc-editor-name { display: flex; gap: 0.5rem; align-items: center; min-inline-size: 0; }
.sc-editor-name code { font-size: 0.75rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sc-editor-chip { display: flex; flex: none; inline-size: 1.5rem; block-size: 1.5rem; border-radius: calc(var(--radius) - 4px); overflow: hidden; border: 1px solid var(--border); }
.sc-editor-chip i { flex: 1; }
.sc-editor-row .ui-input { font-family: var(--font-mono); font-size: 0.75rem; block-size: 2rem; min-inline-size: 0; }
@media (max-width: 40rem) {
	.sc-editor-heads { display: none; }
	.sc-editor-row { grid-template-columns: 1fr 1fr; }
	.sc-editor-name { grid-column: 1 / -1; }
}
`;

/** The editor's client side: reads the tokens as the page has them, previews, copies and saves. */
export const EDITOR_SCRIPT = `
const PRESETS = ${JSON.stringify({ bases: BASES, accents: Object.fromEntries(Object.entries(ACCENTS).map(([k, v]) => [k, v.tokens])) })};
const editor = document.getElementById(${JSON.stringify(EDITOR_ID)});
const root = document.documentElement;
const read = (name) => getComputedStyle(root).getPropertyValue("--" + name).trim();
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
const rows = [...editor.querySelectorAll("[data-token]")];
const fonts = [...editor.querySelectorAll("[data-font]")];
const names = [...rows.map((row) => row.dataset.token), ...fonts.map((f) => f.dataset.font), "radius"];
let saved = {};
const values = {};
const load = () => {
	for (const name of names) values[name] = saved[name] = read(name);
	fill();
};
const fill = () => {
	for (const row of rows) {
		const [light, dark] = pair(values[row.dataset.token]);
		row.querySelector('[data-scheme="light"]').value = light;
		row.querySelector('[data-scheme="dark"]').value = dark;
		paint(row, light, dark);
	}
	for (const f of fonts) f.value = values[f.dataset.font];
	for (const t of editor.querySelectorAll("[data-radius]")) t.setAttribute("aria-pressed", String(t.dataset.radius === values.radius));
};
const paint = (row, light, dark) => {
	const [a, b] = row.querySelectorAll(".sc-editor-chip i");
	a.style.background = light;
	b.style.background = dark;
};
const set = (name, value) => {
	values[name] = value;
	if (value === saved[name]) root.style.removeProperty("--" + name);
	else root.style.setProperty("--" + name, value);
};
const changed = () => Object.fromEntries(names.filter((n) => values[n] !== saved[n]).map((n) => [n, values[n]]));
const apply = (tokens) => {
	for (const [name, [light, dark]] of Object.entries(tokens)) set(name, "light-dark(" + light + ", " + dark + ")");
	fill();
};
let base = PRESETS.bases.Neutral;
editor.addEventListener("click", (event) => {
	const t = event.target.closest("[data-base], [data-accent], [data-radius], [data-editor]");
	if (!t) return;
	if (t.matches(".ui-toggle")) t.setAttribute("aria-pressed", "true");
	if (t.dataset.base) {
		base = PRESETS.bases[t.dataset.base];
		apply(base);
		const accent = editor.querySelector('[data-accent][aria-pressed="true"]');
		if (accent) apply(PRESETS.accents[accent.dataset.accent]);
	} else if (t.dataset.accent) {
		const tokens = PRESETS.accents[t.dataset.accent];
		apply(Object.keys(tokens).length ? tokens : Object.fromEntries(Object.keys(PRESETS.accents.Blue).map((n) => [n, base[n]])));
	} else if (t.dataset.radius) {
		set("radius", t.dataset.radius);
	} else if (t.dataset.editor === "reset") {
		for (const name of names) set(name, saved[name]);
		for (const p of editor.querySelectorAll("[data-base], [data-accent]")) p.setAttribute("aria-pressed", "false");
		fill();
	} else if (t.dataset.editor === "copy") {
		const tokens = Object.entries(changed());
		if (!tokens.length) return toast({ title: "Nothing changed yet" });
		const css = ":root {\\n" + tokens.map(([n, v]) => "\\t--" + n + ": " + v + ";").join("\\n") + "\\n}\\n";
		navigator.clipboard.writeText(css).then(
			() => toast({ title: "Copied", description: "Paste it into your theme.css.", variant: "success" }),
			() => toast({ title: "Couldn't copy", variant: "destructive" }),
		);
	} else if (t.dataset.editor === "save") save(t);
});
editor.addEventListener("input", (event) => {
	const field = event.target;
	if (field.dataset.font) {
		const ok = field.value.trim() !== "" && CSS.supports("font-family", field.value);
		field.setAttribute("aria-invalid", String(!ok));
		if (ok) set(field.dataset.font, field.value.trim());
		return;
	}
	const row = field.closest("[data-token]");
	if (!row) return;
	const [light, dark] = [...row.querySelectorAll("input")].map((i) => i.value.trim());
	const ok = CSS.supports("color", field.value.trim());
	field.setAttribute("aria-invalid", String(!ok));
	if (!ok || !CSS.supports("color", light) || !CSS.supports("color", dark)) return;
	paint(row, light, dark);
	set(row.dataset.token, "light-dark(" + light + ", " + dark + ")");
});
const save = async (button) => {
	const tokens = changed();
	if (!Object.keys(tokens).length) return toast({ title: "Nothing changed yet" });
	button.disabled = true;
	try {
		const res = await fetch(${JSON.stringify(THEME_PATH)}, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ tokens }),
		});
		const body = await res.json();
		if (!res.ok) throw new Error(body.error);
		saved = { ...values };
		toast({ title: body.created ? "Made " + body.file : "Saved to " + body.file, variant: "success" });
	} catch (error) {
		toast({ title: "Couldn't save", description: String(error.message ?? error), variant: "destructive" });
	} finally {
		button.disabled = false;
	}
};
if (document.readyState === "complete") load();
else addEventListener("load", load);
`;
