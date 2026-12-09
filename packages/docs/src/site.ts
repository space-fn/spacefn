// A docs folder rendered once into whole pages, for a website to serve: clean URLs,
// links between pages rewritten to them, a description for each page, and the search index.
import { readFile } from "node:fs/promises";
import { join, posix } from "node:path";

import { assetFile, DIAGRAM_SCRIPT, DIAGRAM_STYLE, iconAsset } from "./assets.ts";
import { cards, pageHref, renderPage, type SourceView } from "./layout.ts";
import { escapeHtml, frontmatter, renderMarkdown, type Rendered } from "./markdown.ts";
import {
	type DocDir,
	type DocNode,
	flattenPages,
	groupOf,
	INDEX_NAMES,
	labelFromName,
	scanDocs,
} from "./tree.ts";

export interface SiteOptions {
	readonly dir: string;
	/** The site's name in the top bar and titles. */
	readonly name: string;
	readonly version?: string;
	/** The logo's URL on the site, also its favicon. */
	readonly logo?: string;
	/** More `<head>` markup for a page, given its URL path and description. Not escaped. */
	readonly head?: (page: { readonly path: string; readonly description: string }) => string;
	/** The URL the site is served at, ending in `/`: `/` unless set. */
	readonly base?: string;
	/** CSS after the reader's styles in each page, such as the App's Theme. */
	readonly theme?: string;
	/** Where to edit a page, given its file relative to `dir`; linked at each page's foot. */
	readonly edit?: (file: string) => string;
	/** List the pages for a sitemap. */
	readonly sitemap?: boolean;
	/** Write `llms.txt`: the site's pages as Markdown links, for agents. */
	readonly llms?: boolean;
}

export interface SitePage {
	/** Its URL path: `/`, `/guides`, `/guides/routes`. */
	readonly path: string;
	readonly title: string;
	readonly description: string;
	readonly html: string;
	/** The page as Markdown, for agents, served at `markdownHref(path)`. */
	readonly markdown: string;
}

export interface SearchEntry {
	readonly source: string;
	readonly title: string;
	readonly href: string;
	readonly group: string | null;
	readonly sections: Rendered["sections"];
}

/** A file the reader loads from `<base>_/`: one of this package's, or one written here. */
export type SiteAsset =
	| { readonly name: string; readonly file: string }
	| { readonly name: string; readonly text: string };

export interface Site {
	readonly pages: readonly SitePage[];
	/** What the reader's search loads from `<base>_/search.json`. */
	readonly search: readonly SearchEntry[];
	/** What to serve under `<base>_/`: the reader's styles and script, search, diagrams, icons. */
	readonly assets: readonly SiteAsset[];
	/** With `sitemap`, every page's URL path, for a sitemap at the request's origin. */
	readonly sitemap?: readonly string[];
	/** With `llms`, the text of `llms.txt`. */
	readonly llms?: string;
}

const DESCRIPTION_LENGTH = 160;

/** The page's frontmatter description, else its first words. */
const describe = (rendered: Rendered | undefined, title: string) => {
	const own = rendered?.frontmatter.description;
	if (own) return own;
	// The first section's text starts with the page's title.
	const texts = (rendered?.sections ?? []).map((section) => {
		const text = section.text.replace(/\s+/g, " ").trim();
		return (text.startsWith(title) ? text.slice(title.length) : text).trim();
	});
	const text = texts.find(Boolean) ?? title;
	return text.length > DESCRIPTION_LENGTH
		? `${text.slice(0, DESCRIPTION_LENGTH - 1).replace(/\s+\S*$/, "")}…`
		: text;
};

/**
 * Links to other pages, written as relative file paths (`../2-conventions.md#x`), as the
 * site's URLs (`/conventions#x`), so they work without a redirect.
 */
export const rewriteLinks = (html: string, rel: string, view: SourceView): string =>
	html.replace(/href="([^"#:?]+?\.md)(#[^"]*)?"/g, (all, link: string, hash = "") => {
		if (link.startsWith("/")) return all;
		const target = posix.normalize(posix.join(posix.dirname(rel), link));
		if (target.startsWith("..")) return all;
		return `href="${pageHref(view, target)}${hash}"`;
	});

/**
 * Where a page's Markdown is served: `/guides/routes.md`, and `index.md` under the base for
 * the site's home, `/index.md` or `/docs/index.md`.
 */
export const markdownHref = (path: string, base = "/"): string =>
	path === "/" || `${path}/` === base ? `${base}index.md` : `${path}.md`;

/** Links to other pages, written as relative file paths, as the site's Markdown URLs. */
const rewriteMarkdownLinks = (markdown: string, rel: string, view: SourceView): string =>
	markdown.replace(/\]\(([^()\s#:?]+?\.md)(#[^)\s]*)?\)/g, (all, link: string, hash = "") => {
		if (link.startsWith("/")) return all;
		const target = posix.normalize(posix.join(posix.dirname(rel), link));
		if (target.startsWith("..")) return all;
		return `](${markdownHref(pageHref(view, target), view.href)}${hash})`;
	});

/** Every page and folder of `dir`, rendered, for a site served at `base`. */
export const renderSite = async (options: SiteOptions): Promise<Site> => {
	const base = options.base ?? "/";
	const view: SourceView = {
		label: options.name,
		href: base,
		version: options.version ?? null,
		logo: options.logo ?? null,
		clean: true,
	};
	const tree = await scanDocs(options.dir);
	const read = (rel: string) => readFile(join(options.dir, rel), "utf8");

	const page = (
		rel: string,
		title: string,
		html: string,
		rendered: Rendered | undefined,
		markdown: string,
		file?: string,
	): SitePage => {
		const path = pageHref(view, rel);
		const description = describe(rendered, title);
		const alternate = `<link rel="alternate" type="text/markdown" href="${markdownHref(path, base)}">`;
		return {
			path,
			title,
			description,
			markdown,
			html: renderPage({
				title,
				html: rewriteLinks(html, rel, view),
				toc: rendered?.toc ?? [],
				diagrams: rendered?.diagrams ?? false,
				base,
				sources: [view],
				source: view,
				tree,
				rel,
				name: options.name,
				head: alternate + (options.head?.({ path, description }) ?? ""),
				live: false,
				...(options.theme && { theme: options.theme }),
				edit: file && options.edit ? options.edit(file) : null,
			}),
		};
	};

	const pages: SitePage[] = [];
	const search: SearchEntry[] = [];
	let diagrams = false;
	for (const doc of flattenPages(tree)) {
		const source = await read(doc.rel);
		const rendered = await renderMarkdown(source);
		diagrams ||= rendered.diagrams;
		const title = rendered.title ?? labelFromName(doc.rel.split("/").pop()!);
		const markdown = rewriteMarkdownLinks(frontmatter(source).body.trim(), doc.rel, view);
		pages.push(page(doc.rel, title, rendered.html, rendered, `${markdown}\n`, doc.rel));
		search.push({
			source: options.name,
			title: doc.title,
			href: pageHref(view, doc.rel),
			group: groupOf(tree, doc.rel),
			sections: rendered.sections.map((section) => ({
				...section,
				text: section.text.slice(0, 4000),
			})),
		});
	}
	const folderMarkdown = (node: DocDir) =>
		`# ${node.label}\n\n${node.children
			.map((child) => {
				const [title, description] =
					child.kind === "dir" ? [child.label, undefined] : [child.title, child.description];
				const href = markdownHref(pageHref(view, child.rel), base);
				return `- [${title}](${href})${description ? `: ${description}` : ""}`;
			})
			.join("\n")}\n`;
	// A folder without an index page shows its entries as cards.
	const folders = (nodes: readonly DocNode[]): void => {
		for (const node of nodes) {
			if (node.kind !== "dir") continue;
			const indexed = node.children.some(
				(child) => child.kind === "page" && INDEX_NAMES.includes(child.rel.split("/").pop()!),
			);
			if (!indexed)
				pages.push(
					page(
						node.rel,
						node.label,
						`<h1>${escapeHtml(node.label)}</h1>${cards(view, node.children)}`,
						undefined,
						folderMarkdown(node),
					),
				);
			folders(node.children);
		}
	};
	folders(tree);

	const reader = (name: string) => ({ name, file: assetFile(name)! });
	const assets: SiteAsset[] = [
		reader("reader.css"),
		reader("reader.js"),
		{ name: "search.json", text: JSON.stringify(search) },
		...(diagrams ? [reader(DIAGRAM_SCRIPT), reader(DIAGRAM_STYLE)] : []),
		...[...new Set(icons(tree))].map((name) => reader(iconAsset(name))),
	];
	return {
		pages,
		search,
		assets,
		...(options.sitemap && { sitemap: pages.map((p) => p.path) }),
		...(options.llms && { llms: llmsText(options.name, pages, base) }),
	};
};

/** Every sidebar icon's name in the tree. */
const icons = (nodes: readonly DocNode[]): string[] =>
	nodes.flatMap((node) => [
		...(node.icon ? [node.icon] : []),
		...(node.kind === "dir" ? icons(node.children) : []),
	]);

/** `llms.txt`: the site's name, then each page's Markdown as a link with its description. */
const llmsText = (name: string, pages: readonly SitePage[], base: string) =>
	`# ${name}\n\n${pages
		.map((p) => `- [${p.title}](${markdownHref(p.path, base)}): ${p.description}`)
		.join("\n")}\n`;
