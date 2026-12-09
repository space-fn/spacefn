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
	type LinkExtension,
	render,
	type SchemeLink,
	type TocEntry,
	type Trust,
} from "./render.ts";

export type {
	Extension,
	FenceExtension,
	InlineExtension,
	LinkExtension,
	SchemeLink,
	TocEntry,
	Trust,
} from "./render.ts";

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

/**
 * HTML this renderer made, which spacefn's `Ui.prose(h, { html })` takes in a Page.
 * It's a string, so an Endpoint can still send it with `raw(html)`.
 */
export type TrustedHtml = string & { readonly "~spacefn": "html" };

export interface Rendered {
	/** The HTML, for the Kit's `prose`. */
	readonly html: TrustedHtml;
	/** The first `# heading`, if there is one. */
	readonly title: string | null;
	/** Its `##` and `###` headings, with the ids their HTML carries. */
	readonly toc: readonly TocEntry[];
	/** Whether it has a `mermaid` block, which the Kit's client draws. */
	readonly diagrams: boolean;
}

/**
 * Renders Markdown. When its extensions' `resolve` take a context, each render passes one:
 * `md.render(body, { context: { pages: (ids) => … } })`.
 */
export interface Renderer<Ctx = unknown> {
	readonly render: (
		source: string,
		...options: unknown extends Ctx
			? [options?: RenderOptions]
			: [options: RenderOptions & { readonly context: Ctx }]
	) => Promise<Rendered>;
}

export interface RendererOptions<Ctx = unknown> {
	/**
	 * The languages to highlight, each imported from Shiki: `import ts from "shiki/langs/typescript.mjs"`.
	 * Code in any other language shows as plain lines, so a Worker ships only these grammars.
	 */
	readonly languages?: readonly (readonly LanguageRegistration[])[];
	readonly extensions?: readonly Extension<Ctx>[];
}

const make = <Ctx = unknown>(options: RendererOptions<Ctx> = {}): Renderer<Ctx> => {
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
		render: async (source, ...rest) => {
			const given: RenderOptions & { readonly context?: unknown } = rest[0] ?? {};
			const trust = given.trust ?? "untrusted";
			const page = await render(source, highlighter, {
				trust,
				idPrefix: given.idPrefix ?? (trust === "untrusted" ? "user-content-" : ""),
				extensions: options.extensions ?? [],
				context: given.context,
			});
			return {
				html: page.html as TrustedHtml,
				title: page.title,
				toc: page.toc,
				diagrams: page.diagrams,
			};
		},
	};
};

/**
 * An inline syntax, declared once and passed to `Markdown.make`. `Ctx` is what its `resolve`
 * needs from each render, such as the tenant's lookups.
 */
const inline = <A = never, Ctx = unknown>(spec: {
	readonly pattern: RegExp;
	readonly resolve?: NonNullable<InlineExtension<A, Ctx>["resolve"]>;
	readonly render: (match: RegExpExecArray, found: A | undefined) => string;
}): InlineExtension<A, Ctx> => ({ _tag: "InlineExtension", ...spec });

/**
 * Links of one scheme, declared once and passed to `Markdown.make`: `Markdown.link("mention", …)`
 * claims `[@Ada](mention:mem_01…)`, in untrusted Markdown too, and `resolve` looks up every
 * target on the page at once.
 */
const link = <A = never, Ctx = unknown>(
	scheme: string,
	spec: {
		readonly resolve?: (
			links: readonly SchemeLink[],
			context: Ctx,
		) => ReadonlyMap<string, A> | Promise<ReadonlyMap<string, A>>;
		readonly render: (link: SchemeLink, found: A | undefined) => string;
	},
): LinkExtension<A, Ctx> => ({ _tag: "LinkExtension", scheme, ...spec });

/** A fenced block's language, declared once and passed to `Markdown.make`. */
const fence = <Ctx = unknown>(
	lang: string,
	spec: {
		readonly render: (code: string, meta: string, context: Ctx) => string | Promise<string>;
	},
): FenceExtension<Ctx> => ({ _tag: "FenceExtension", lang, render: spec.render });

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
	link,
	fence,
	/** Escapes text for HTML, for what an extension puts in its output. */
	escape: escapeHtml,
} as const;
