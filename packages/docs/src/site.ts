// A docs folder rendered once into whole pages, for a website to serve: clean URLs,
// links between pages rewritten to them, a description for each page, and the search index.
import { readFile } from "node:fs/promises";
import { join, posix } from "node:path";

import { cards, pageHref, renderPage, type SourceView } from "./layout.ts";
import { escapeHtml, renderMarkdown, type Rendered } from "./markdown.ts";
import {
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
}

export interface SitePage {
	/** Its URL path: `/`, `/guides`, `/guides/routes`. */
	readonly path: string;
	readonly title: string;
	readonly description: string;
	readonly html: string;
}

export interface SearchEntry {
	readonly source: string;
	readonly title: string;
	readonly href: string;
	readonly group: string | null;
	readonly sections: Rendered["sections"];
}

export interface Site {
	readonly pages: readonly SitePage[];
	/** What the reader's search loads from `/_/search.json`. */
	readonly search: readonly SearchEntry[];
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

/** Every page and folder of `dir`, rendered, for a site served at `/`. */
export const renderSite = async (options: SiteOptions): Promise<Site> => {
	const view: SourceView = {
		label: options.name,
		href: "/",
		version: options.version ?? null,
		logo: options.logo ?? null,
		clean: true,
	};
	const tree = await scanDocs(options.dir);
	const render = (rel: string) =>
		readFile(join(options.dir, rel), "utf8").then((source) => renderMarkdown(source));

	const page = (
		rel: string,
		title: string,
		html: string,
		rendered: Rendered | undefined,
	): SitePage => {
		const path = pageHref(view, rel);
		const description = describe(rendered, title);
		return {
			path,
			title,
			description,
			html: renderPage({
				title,
				html: rewriteLinks(html, rel, view),
				toc: rendered?.toc ?? [],
				mermaid: rendered?.mermaid ?? false,
				base: "/",
				sources: [view],
				source: view,
				tree,
				rel,
				name: options.name,
				head: options.head?.({ path, description }) ?? "",
				live: false,
			}),
		};
	};

	const pages: SitePage[] = [];
	const search: SearchEntry[] = [];
	for (const doc of flattenPages(tree)) {
		const rendered = await render(doc.rel);
		const title = rendered.title ?? labelFromName(doc.rel.split("/").pop()!);
		pages.push(page(doc.rel, title, rendered.html, rendered));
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
					),
				);
			folders(node.children);
		}
	};
	folders(tree);
	return { pages, search };
};
