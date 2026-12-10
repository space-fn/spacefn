/**
 * The showcase's frame: a page is categories of sections, a section a grid of
 * specimens, each one component (or a few of a kind) in a card with its name
 * and the helpers that draw it.
 */
import { html, type HtmlValue } from "../../html.ts";

export interface Specimen {
	readonly name: string;
	/** The helpers it shows, such as `button`. */
	readonly api?: ReadonlyArray<string>;
	/** Spans the whole row. */
	readonly wide?: boolean;
	readonly body: HtmlValue;
}

export interface Section {
	readonly id: string;
	readonly title: string;
	readonly description: string;
	readonly specimens: ReadonlyArray<Specimen>;
}

export interface Category {
	readonly title: string;
	readonly sections: ReadonlyArray<Section>;
}

export const specimen = (
	name: string,
	api: ReadonlyArray<string>,
	body: HtmlValue,
	wide = false,
): Specimen => ({ name, api, body, wide });

const words = (s: Specimen) => [s.name, ...(s.api ?? [])].join(" ").toLowerCase();

const specimenHtml = (s: Specimen) =>
	html`<article class="sc-specimen" ${s.wide ? "data-wide" : ""} data-words="${words(s)}">
		<header class="sc-specimen-head">
			<h3>${s.name}</h3>
			${
				s.api?.length
					? html`<span class="sc-api">${s.api.map((name) => html`<code>${name}</code>`)}</span>`
					: ""
			}
		</header>
		<div class="sc-specimen-preview">${s.body}</div>
	</article>`;

export const sectionHtml = (category: string, section: Section) =>
	html`<section class="sc-section" id="${section.id}" aria-labelledby="${section.id}-title">
		<header class="sc-section-head">
			<p class="sc-eyebrow">${category}</p>
			<h2 id="${section.id}-title">${section.title}</h2>
			<p class="sc-lead">${section.description}</p>
		</header>
		<div class="sc-grid">${section.specimens.map(specimenHtml)}</div>
	</section>`;

export const navHtml = (categories: ReadonlyArray<Category>) =>
	html`<nav class="sc-nav" aria-label="Sections">
		<input
			class="ui-input sc-filter"
			type="search"
			placeholder="Filter components…"
			aria-label="Filter components"
		/>
		${categories.map(
			(category) =>
				html`<div class="sc-nav-group">
					<p class="sc-nav-title">${category.title}</p>
					${category.sections.map(
						(section) =>
							html`<a class="sc-nav-link" href="#${section.id}" data-section="${section.id}">
								${section.title}<span class="sc-count">${section.specimens.length}</span>
							</a>`,
					)}
				</div>`,
		)}
		<p class="sc-nav-empty" hidden>Nothing matches.</p>
	</nav>`;

export const STYLE = `
body { margin: 0; }
.sc { display: grid; grid-template-columns: 15rem minmax(0, 1fr); grid-template-rows: auto 1fr; min-block-size: 100dvh;
	background: var(--background); color: var(--foreground); font-family: var(--font-sans); }
.sc-top { grid-column: 1 / -1; position: sticky; inset-block-start: 0; z-index: 30; display: flex; align-items: center; gap: 0.75rem;
	block-size: 3.25rem; padding-inline: 1.25rem; border-block-end: 1px solid var(--border);
	background: color-mix(in oklch, var(--background) 85%, transparent); backdrop-filter: blur(8px); }
.sc-brand { display: flex; align-items: baseline; gap: 0.5rem; margin-inline-end: auto; }
.sc-brand strong { font-size: 0.9375rem; }
.sc-brand a { font-size: 0.9375rem; color: var(--muted-foreground); text-decoration: none; }
.sc-brand a:hover { color: var(--foreground); }
.sc-brand span { font-size: 0.8125rem; color: var(--muted-foreground); }
.sc-nav { position: sticky; inset-block-start: 3.25rem; block-size: calc(100dvh - 3.25rem); overflow-y: auto; scrollbar-width: thin;
	display: flex; flex-direction: column; gap: 1.25rem; padding: 1rem 0.75rem 2rem; border-inline-end: 1px solid var(--border); }
.sc-filter { inline-size: 100%; }
.sc-nav-group { display: flex; flex-direction: column; gap: 1px; }
.sc-nav-title { margin: 0 0 0.25rem; padding-inline: 0.5rem; font-size: 0.75rem; font-weight: 500; color: var(--muted-foreground); }
.sc-nav-link { display: flex; align-items: center; justify-content: space-between; padding: 0.3125rem 0.5rem; border-radius: var(--radius-md);
	font-size: 0.875rem; color: var(--foreground); text-decoration: none; }
.sc-nav-link:hover { background: var(--accent); color: var(--accent-foreground); }
.sc-nav-link[aria-current="true"] { background: var(--secondary); font-weight: 500; }
.sc-nav-link[hidden], .sc-nav-group[hidden] { display: none; }
.sc-count { font-size: 0.75rem; color: var(--muted-foreground); font-variant-numeric: tabular-nums; }
.sc-nav-empty { padding-inline: 0.5rem; font-size: 0.875rem; color: var(--muted-foreground); }
.sc-main { display: flex; flex-direction: column; gap: 4rem; inline-size: 100%; max-inline-size: 76rem; min-inline-size: 0;
	padding: 2rem clamp(1rem, 4vw, 3rem) 8rem; box-sizing: border-box; }
.sc-section { display: flex; flex-direction: column; gap: 1.25rem; scroll-margin-block-start: 4.5rem; }
.sc-section[hidden] { display: none; }
.sc-section-head { display: flex; flex-direction: column; gap: 0.25rem; }
.sc-section-head > * { margin: 0; }
.sc-eyebrow { font-size: 0.75rem; font-weight: 500; color: var(--muted-foreground); }
.sc-section-head h2 { font-size: 1.5rem; font-weight: 600; letter-spacing: -0.01em; }
.sc-lead { max-inline-size: 42rem; font-size: 0.9375rem; color: var(--muted-foreground); }
.sc-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(22rem, 100%), 1fr)); gap: 1rem; align-items: start; }
.sc-specimen { display: flex; flex-direction: column; min-inline-size: 0; border: 1px solid var(--border); border-radius: var(--radius-lg);
	background: var(--background); }
.sc-specimen[data-wide] { grid-column: 1 / -1; }
.sc-specimen[hidden] { display: none; }
.sc-specimen-head { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; flex-wrap: wrap;
	padding: 0.625rem 1rem; border-block-end: 1px solid var(--border); }
.sc-specimen-head h3 { margin: 0; font-size: 0.8125rem; font-weight: 500; }
.sc-api { display: flex; flex-wrap: wrap; gap: 0.25rem; }
.sc-api code { padding: 0.0625rem 0.375rem; border-radius: var(--radius-sm); background: var(--muted); color: var(--muted-foreground);
	font-family: var(--font-mono); font-size: 0.6875rem; }
.sc-specimen-preview { display: flex; flex-direction: column; gap: 1rem; padding: 1.25rem; min-inline-size: 0; }
.sc-swatches { display: grid; grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr)); gap: 0.75rem; }
.sc-swatch { display: flex; flex-direction: column; gap: 0.375rem; font-size: 0.75rem; }
.sc-swatch-chip { block-size: 3rem; border: 1px solid var(--border); border-radius: var(--radius-md); }
.sc-swatch code { font-family: var(--font-mono); color: var(--muted-foreground); }
.sc-shapes { display: flex; flex-wrap: wrap; gap: 1rem; }
.sc-shape { display: grid; place-items: center; inline-size: 5.5rem; block-size: 4rem; border: 1px solid var(--border);
	background: var(--card); font-size: 0.75rem; color: var(--muted-foreground); }
.sc-target { display: grid; place-items: center; block-size: 6rem; border: 1px dashed var(--border); border-radius: var(--radius-md);
	color: var(--muted-foreground); font-size: 0.875rem; }
/* contain: a phone's bottom rail stays in the specimen. */
.sc-shell { display: flex; contain: layout; block-size: 18rem; border: 1px solid var(--border); border-radius: var(--radius-lg); overflow: hidden; }
/* The rail fills the specimen, not the screen, so its foot shows. */
@media (width >= 48rem) { .sc-shell > .ui-rail { block-size: auto; } }
@media (max-width: 56rem) {
	.sc { grid-template-columns: minmax(0, 1fr); }
	.sc-nav { position: static; block-size: auto; flex-direction: row; flex-wrap: wrap; border-inline-end: 0; border-block-end: 1px solid var(--border); }
	.sc-filter { flex-basis: 100%; }
}
`;
