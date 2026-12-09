// Markdown to HTML for the reader and `.md` imports, rendered when building: `render.ts` with
// every language Shiki bundles, loaded as a page needs it.
import { bundledLanguages, createHighlighter, type Highlighter as Shiki } from "shiki";

import {
	ALIASES,
	type Highlighter,
	render,
	type Section,
	THEMES,
	type TocEntry,
} from "./render.ts";

export {
	alerts,
	codeGroups,
	escapeHtml,
	parseInfo,
	type Section,
	slugger,
	textOf,
	type TocEntry,
} from "./render.ts";

export interface Rendered {
	readonly html: string;
	/** The first `# heading`, if the page has one. */
	readonly title: string | null;
	readonly toc: readonly TocEntry[];
	readonly sections: readonly Section[];
	/** Whether the page has a `mermaid` block, so the page loads spacefn-diagram. */
	readonly diagrams: boolean;
	readonly frontmatter: Frontmatter;
}

/** The `key: value` lines between `---` fences at the top of a page. */
export type Frontmatter = Readonly<Record<string, string>>;

export const frontmatter = (source: string): { data: Frontmatter; body: string } => {
	const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(source);
	if (!match) return { data: {}, body: source };
	const data: Record<string, string> = {};
	for (const line of match[1]!.split(/\r?\n/)) {
		const pair = /^([\w-]+):\s*(.*)$/.exec(line);
		if (pair) data[pair[1]!] = pair[2]!.trim().replace(/^(["'])(.*)\1$/, "$2");
	}
	return { data, body: source.slice(match[0].length) };
};

let shiki: Promise<Shiki> | undefined;

/** Every language Shiki bundles, each loaded the first time a page uses it. */
const bundled: Highlighter = {
	known: (lang) => {
		const name = ALIASES[lang] ?? lang;
		return name in bundledLanguages ? name : null;
	},
	load: async (langs) => {
		const highlighter = await (shiki ??= createHighlighter({
			themes: Object.values(THEMES),
			langs: [],
		}));
		const missing = langs.filter((lang) => !highlighter.getLoadedLanguages().includes(lang));
		if (missing.length > 0)
			await highlighter.loadLanguage(...(missing as (keyof typeof bundledLanguages)[]));
		return highlighter;
	},
};

/**
 * Renders a docs page. Raw HTML and every link pass through unchanged, so give it
 * Markdown you wrote, never what a user typed: that would be stored XSS.
 */
export const renderMarkdown = async (source: string): Promise<Rendered> => {
	const { data, body } = frontmatter(source);
	const page = await render(body, bundled, { trust: "trusted", idPrefix: "", extensions: [] });
	return { ...page, title: data.title ?? page.title, frontmatter: data };
};
