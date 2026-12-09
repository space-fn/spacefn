// spacefn-docs/markdown: Markdown rendered on a request, in a Worker or on Bun, for what users write.
import { createHighlighterCore, type HighlighterCore, type LanguageRegistration } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import githubDark from "shiki/themes/github-dark.mjs";
import githubLight from "shiki/themes/github-light.mjs";

import {
	ALIASES,
	escapeHtml,
	type Extension,
	type FenceExtension,
	type Highlighter,
	type InlineExtension,
	render,
	type TocEntry,
	type Trust,
} from "./render.ts";

export type { Extension, FenceExtension, InlineExtension, TocEntry, Trust } from "./render.ts";

export interface RenderOptions {
	/**
	 * Who wrote it. `"untrusted"`, the default, shows raw HTML as text but for a few bare tags
	 * (`<details>`, `<kbd>`, `<sub>` and the like), drops links that aren't http(s), mailto or a
	 * path, and opens outbound ones in a new tab with `rel="nofollow ugc noopener noreferrer"`.
	 */
	readonly trust?: Trust;
	/** Put before every id the HTML carries. Default: `"user-content-"` untrusted, none trusted. */
	readonly idPrefix?: string;
}

export interface Rendered {
	/** The HTML, for the Kit's `prose`. */
	readonly html: string;
	/** The first `# heading`, if there is one. */
	readonly title: string | null;
	/** Its `##` and `###` headings, with the ids their HTML carries. */
	readonly toc: readonly TocEntry[];
	/** Whether it has a `mermaid` block, which the Kit's client draws. */
	readonly diagrams: boolean;
}

export interface Renderer {
	readonly render: (source: string, options?: RenderOptions) => Promise<Rendered>;
}

export interface RendererOptions {
	/**
	 * The languages to highlight, each imported from Shiki: `import ts from "shiki/langs/typescript.mjs"`.
	 * Code in any other language shows as plain lines, so a Worker ships only these grammars.
	 */
	readonly languages?: readonly (readonly LanguageRegistration[])[];
	readonly extensions?: readonly Extension[];
}

const make = (options: RendererOptions = {}): Renderer => {
	const registrations = (options.languages ?? []).flat();
	const names = new Set(registrations.flatMap((lang) => [lang.name, ...(lang.aliases ?? [])]));
	let shiki: Promise<HighlighterCore> | undefined;
	const highlighter: Highlighter = {
		known: (lang) => {
			const name = ALIASES[lang] ?? lang;
			return names.has(name) ? name : null;
		},
		load: () =>
			(shiki ??= createHighlighterCore({
				themes: [githubLight, githubDark],
				langs: registrations,
				// Workers can't compile WebAssembly from bytes, so Shiki's regexes run as JavaScript.
				engine: createJavaScriptRegexEngine({ forgiving: true }),
			})),
	};
	return {
		render: async (source, { trust = "untrusted", idPrefix }: RenderOptions = {}) => {
			const page = await render(source, highlighter, {
				trust,
				idPrefix: idPrefix ?? (trust === "untrusted" ? "user-content-" : ""),
				extensions: options.extensions ?? [],
			});
			return { html: page.html, title: page.title, toc: page.toc, diagrams: page.diagrams };
		},
	};
};

/** An inline syntax, declared once and passed to `Markdown.make`. */
const inline = <A = never>(spec: {
	readonly pattern: RegExp;
	readonly resolve?: NonNullable<InlineExtension<A>["resolve"]>;
	readonly render: (match: RegExpExecArray, found: A | undefined) => string;
}): InlineExtension<A> => ({ _tag: "InlineExtension", ...spec });

/** A fenced block's language, declared once and passed to `Markdown.make`. */
const fence = (
	lang: string,
	spec: { readonly render: (code: string, meta: string) => string | Promise<string> },
): FenceExtension => ({ _tag: "FenceExtension", lang, render: spec.render });

/**
 * Markdown rendered on a request: the same GitHub-flavoured Markdown as a `.md` import, with
 * highlighted code, alerts, footnotes, math and diagrams, made safe to show what users write.
 *
 * ```ts
 * const Comments = Markdown.make({ languages: [ts], extensions: [Mention] });
 * const { html, toc, title } = await Comments.render(comment.body);
 * ```
 */
export const Markdown = {
	make,
	inline,
	fence,
	/** Escapes text for HTML, for what an extension puts in its output. */
	escape: escapeHtml,
} as const;
