// The types of pages.gen.js, which scripts/prerender.ts writes from spacefn-docs.

export interface DocsPage {
	readonly title: string;
	readonly description: string;
	/** The whole page, with the site's URL as ORIGIN. */
	readonly html: string;
	/** The page as Markdown, served at the page's path with `.md` (`/index.md` for `/`). */
	readonly markdown: string;
}

/** Every page, by its URL path: `/`, `/guides`, `/guides/routes`. */
export declare const pages: Readonly<Record<string, DocsPage>>;
