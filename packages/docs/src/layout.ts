// The reader's HTML around a rendered page: top bar, sidebar, "On this page", pager.
import { ASSETS, DIAGRAM_SCRIPT, DIAGRAM_STYLE, iconAsset } from "./assets.ts";
import { escapeHtml, type TocEntry } from "./markdown.ts";
import { type DocNode, type DocPage, flattenPages, groupOf, urlPath } from "./tree.ts";

/** A sidebar icon: the SVG as a mask, so it takes the link's color. */
const tabler = (base: string, name: string | null) =>
	name
		? `<span class="nav-icon" style="--icon:url(${base}${ASSETS}${iconAsset(name)})" aria-hidden="true"></span>`
		: "";

const icon = (body: string, extra = "") =>
	`<svg class="icon${extra}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

/**
 * The reader's own icons: Tabler's outline icons (MIT), by the name in the comment, inlined
 * so the top bar needs no requests.
 */
const ICONS = {
	// search
	search: icon('<path d="M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0"/><path d="M21 21l-6 -6"/>'),
	// sun
	sun: icon(
		'<path d="M8 12a4 4 0 1 0 8 0a4 4 0 1 0 -8 0"/><path d="M3 12h1m8 -9v1m8 8h1m-9 8v1m-6.4 -15.4l.7 .7m12.1 -.7l-.7 .7m0 11.4l.7 .7m-12.1 -.7l-.7 .7"/>',
		" icon-sun",
	),
	// moon
	moon: icon(
		'<path d="M12 3c.132 0 .263 0 .393 0a7.5 7.5 0 0 0 7.92 12.446a9 9 0 1 1 -8.313 -12.454l0 .008"/>',
		" icon-moon",
	),
	// menu-2
	menu: icon('<path d="M4 6l16 0"/><path d="M4 12l16 0"/><path d="M4 18l16 0"/>'),
	// list
	list: icon(
		'<path d="M9 6l11 0"/><path d="M9 12l11 0"/><path d="M9 18l11 0"/><path d="M5 6l0 .01"/><path d="M5 12l0 .01"/><path d="M5 18l0 .01"/>',
	),
	// folder
	folder: icon(
		'<path d="M5 4h4l3 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-11a2 2 0 0 1 2 -2"/>',
	),
	// file
	file: icon(
		'<path d="M14 3v4a1 1 0 0 0 1 1h4"/><path d="M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2"/>',
	),
};

/** One docs folder as the reader shows it: a tab in the top bar, its own sidebar. */
export interface SourceView {
	readonly label: string;
	/** Its URL: the reader's base plus the source's prefix, ending in `/`. */
	readonly href: string;
	readonly version: string | null;
	/** The logo's URL, if the folder has one. */
	readonly logo: string | null;
	/** Pages at URLs without `.md`, and folders without a trailing `/`, as a website has them. */
	readonly clean?: boolean;
}

export interface PageInput {
	readonly title: string;
	readonly html: string;
	readonly toc: readonly TocEntry[];
	/** Whether the page has diagrams, so it loads spacefn-diagram. */
	readonly diagrams: boolean;
	/** The reader's base URL, ending in `/`. */
	readonly base: string;
	readonly sources: readonly SourceView[];
	readonly source: SourceView;
	readonly tree: readonly DocNode[];
	/** The shown page or folder, relative to the source's folder. */
	readonly rel: string;
	/** The site's name in the top bar and the tab title. */
	readonly name: string;
	/** More markup for `<head>`, such as a description and canonical link. Not escaped. */
	readonly head?: string;
	/** Whether the page reloads when a docs file changes; true unless set. */
	readonly live?: boolean;
	/** CSS after the reader's styles, such as the App's Theme. Not escaped. */
	readonly theme?: string;
	/** Where to edit the page's file, linked at its foot. */
	readonly edit?: string | null;
}

export const pageHref = (source: SourceView, rel: string): string => {
	const path = urlPath(rel).split("/").map(encodeURIComponent).join("/");
	if (!source.clean) return source.href + path;
	return (source.href + path.replace(/(^|\/)(index|README)\.md$/, "").replace(/\.md$/, "")).replace(
		/(.)\/$/,
		"$1",
	);
};

const dirHref = (source: SourceView, rel: string) =>
	source.clean ? pageHref(source, rel) : `${pageHref(source, rel)}/`;

const active = (on: boolean) => (on ? ' class="active" aria-current="page"' : "");

/**
 * A sidebar folder's `<details>` attributes: open when it holds the current page, and
 * `data-nav` to remember it by, so `NAV_BOOT` and the reader's script keep the ones you
 * opened or closed that way on the next page.
 */
const folderState = (source: SourceView, rel: string, current: string) => {
	const here = current.startsWith(`${rel}/`);
	return `${here ? " open data-current" : ""} data-nav="${escapeHtml(source.href + rel)}"`;
};

const navList = (
	base: string,
	source: SourceView,
	nodes: readonly DocNode[],
	current: string,
): string => {
	const items = nodes.map((node) => {
		if (node.kind === "page")
			return `<li><a href="${pageHref(source, node.rel)}"${active(node.rel === current)}>${tabler(base, node.icon)}${escapeHtml(node.title)}</a></li>`;
		return `<li><details${folderState(source, node.rel, current)}><summary><span>${tabler(base, node.icon)}${escapeHtml(node.label)}</span></summary>${navList(base, source, node.children, current)}</details></li>`;
	});
	return `<ul class="nav-list">${items.join("")}</ul>`;
};

/** The tree in reading order: each run of loose pages as a list, each folder as a titled group. */
const sidebar = (input: PageInput): string => {
	const { base, source, tree, rel } = input;
	const parts: string[] = [];
	let pages: DocPage[] = [];
	const flush = () => {
		if (pages.length)
			parts.push(
				`<ul class="nav-top">${pages
					.map(
						(page) =>
							`<li><a href="${pageHref(source, page.rel)}"${active(page.rel === rel)}>${tabler(base, page.icon)}${escapeHtml(page.title)}</a></li>`,
					)
					.join("")}</ul>`,
			);
		pages = [];
	};
	for (const node of tree) {
		if (node.kind === "page") {
			pages.push(node);
			continue;
		}
		flush();
		parts.push(
			`<details class="nav-group"${folderState(source, node.rel, rel)}><summary class="nav-group-title">${tabler(base, node.icon)}${escapeHtml(node.label)}</summary>${navList(base, source, node.children, rel)}</details>`,
		);
	}
	flush();
	const tabs =
		input.sources.length > 1 ? `<div class="nav-sources">${sourceTabs(input)}</div>` : "";
	return `<aside class="sidebar" id="sidebar">${tabs}<nav aria-label="Docs">${parts.join("")}</nav><script>${NAV_BOOT}</script></aside>`;
};

const sourceTabs = ({ sources, source }: PageInput) =>
	sources
		.map(
			(view) =>
				`<a class="source-tab${view === source ? " active" : ""}" href="${view.href}">${escapeHtml(view.label)}${view.version ? `<span class="version">v${escapeHtml(view.version)}</span>` : ""}</a>`,
		)
		.join("");

const toc = (entries: readonly TocEntry[]) => {
	if (entries.length < 2) return '<aside class="toc"></aside>';
	const items = entries
		.map(
			(entry) =>
				`<li class="depth-${entry.depth}"><a href="#${entry.id}">${escapeHtml(entry.text)}</a></li>`,
		)
		.join("");
	return `<aside class="toc"><p class="toc-title">${ICONS.list}On this page</p><ul>${items}</ul></aside>`;
};

const pager = ({ source, tree, rel }: PageInput) => {
	const pages = flattenPages(tree);
	const i = pages.findIndex((page) => page.rel === rel);
	if (i === -1) return "";
	const link = (page: DocPage | undefined, cls: string, label: string) =>
		page
			? `<a class="${cls}" href="${pageHref(source, page.rel)}"><small>${label}</small><strong>${escapeHtml(page.title)}</strong></a>`
			: "";
	const prev = link(pages[i - 1], "prev", "← Previous");
	const next = link(pages[i + 1], "next", "Next →");
	return prev || next ? `<nav class="pager" aria-label="Pagination">${prev}${next}</nav>` : "";
};

/** A folder without an index page: a card per entry. */
export const cards = (source: SourceView, nodes: readonly DocNode[]): string => {
	const items = nodes.map((node) => {
		const [href, title, meta, glyph] =
			node.kind === "dir"
				? [
						dirHref(source, node.rel),
						node.label,
						`${flattenPages(node.children).length} pages`,
						ICONS.folder,
					]
				: [pageHref(source, node.rel), node.title, node.description ?? "", ICONS.file];
		return `<li><a class="card" href="${href}"><span class="card-title">${glyph}${escapeHtml(title)}</span>${meta ? `<span class="card-meta">${escapeHtml(meta)}</span>` : ""}</a></li>`;
	});
	return `<ul class="cards">${items.join("")}</ul>`;
};

// Runs right after the sidebar, so folders open or closed on an earlier page are the same
// before the first paint. The folder of the current page stays open.
const NAV_BOOT =
	"(function(){try{var s=JSON.parse(localStorage.getItem('spacefn-docs-nav')||'{}');document.querySelectorAll('#sidebar details[data-nav]:not([data-current])').forEach(function(e){var o=s[e.dataset.nav];if(o!==undefined)e.open=o})}catch(e){}})()";

// Runs in <head>, so the saved theme applies before the first paint.
const THEME_BOOT =
	"(function(){try{var t=localStorage.getItem('spacefn-docs-theme');if(t==='dark'||(!t&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.classList.add('dark')}catch(e){}})()";

export const renderPage = (input: PageInput): string => {
	const { title, html, base, source, name } = input;
	const group = groupOf(input.tree, input.rel);
	const eyebrow = group ? `<div class="eyebrow">${escapeHtml(group)}</div>` : "";
	// The site's logo: the first doc set's (the app's), else the open one's.
	const logoUrl = input.sources[0]?.logo ?? source.logo;
	const logo = logoUrl ? `<img src="${escapeHtml(logoUrl)}" alt="" width="28" height="28">` : "";
	const icon = logoUrl ? `<link rel="icon" href="${escapeHtml(logoUrl)}">` : "";
	const next = pager(input);
	const edit = input.edit
		? `<a class="edit-link" href="${escapeHtml(input.edit)}">Edit this page</a>`
		: "";
	const foot = next || edit ? `<footer class="page-foot">${edit}${next}</footer>` : "";
	const theme = input.theme
		? `<style>${input.theme.replace(/<\/style/gi, "<\\/style")}</style>`
		: "";
	const pageTitle = [name, `${name} docs`].includes(title)
		? `${name} docs`
		: `${title} · ${name} docs`;
	const config = JSON.stringify({
		base,
		diagram: input.diagrams
			? { script: `${base}${ASSETS}${DIAGRAM_SCRIPT}`, style: `${base}${ASSETS}${DIAGRAM_STYLE}` }
			: null,
		live: input.live ?? true,
	}).replace(/</g, "\\u003c");
	return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(pageTitle)}</title>${icon}${input.head ?? ""}<script>${THEME_BOOT}</script><link rel="stylesheet" href="${base}${ASSETS}reader.css">${theme}</head><body>
<header class="topbar">
<button class="icon-btn menu-btn" type="button" aria-label="Toggle navigation" aria-controls="sidebar" aria-expanded="false">${ICONS.menu}</button>
<a class="brand" href="${input.sources[0]?.href ?? source.href}">${logo}<span>${escapeHtml(name)}</span><span class="brand-tag">docs</span></a>
<nav class="topbar-sources" aria-label="Doc sets">${input.sources.length > 1 ? sourceTabs(input) : ""}</nav>
<button class="topbar-search" type="button" aria-label="Search docs">${ICONS.search}<span>Search…</span><kbd>⌘K</kbd></button>
<button class="icon-btn theme-toggle" type="button" aria-label="Toggle dark mode">${ICONS.sun}${ICONS.moon}</button>
</header>
<div class="shell">${sidebar(input)}<main class="content">${eyebrow}<article class="prose">${html}</article>${foot}</main>${toc(input.toc)}</div>
<dialog class="search-dialog" aria-label="Search docs"><div class="search-field">${ICONS.search}<input type="search" placeholder="Search the docs" autocomplete="off" spellcheck="false"><kbd>esc</kbd></div><ul class="search-results" role="listbox"></ul></dialog>
<script type="application/json" id="docs-config">${config}</script><script type="module" src="${base}${ASSETS}reader.js"></script></body></html>`;
};
