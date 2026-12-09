// Markdown to HTML, shared by the build (`renderMarkdown`) and the runtime (`spacefn-docs/markdown`):
// GitHub-flavoured Markdown, code highlighted by Shiki, `<code-group>` tabs, GitHub alerts, footnotes,
// `$math$` and `mermaid` diagram blocks. It never imports Shiki's bundle of every language, so a
// Worker that renders at runtime ships only the languages it names.
import {
	transformerMetaHighlight,
	transformerNotationDiff,
	transformerNotationErrorLevel,
	transformerNotationFocus,
	transformerNotationHighlight,
} from "@shikijs/transformers";
import { Marked, type MarkedExtension, type Token, type Tokens } from "marked";
import type { HighlighterCore } from "shiki/core";
import temml from "temml";

export interface TocEntry {
	readonly depth: 2 | 3;
	readonly text: string;
	readonly id: string;
}

/** A page's text under each heading, for search. */
export interface Section {
	readonly id: string | null;
	readonly heading: string | null;
	readonly text: string;
}

export const escapeHtml = (text: string): string =>
	text.replace(
		/[&<>"']/g,
		(c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
	);

const ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	"#39": "'",
	nbsp: " ",
};

const decodeHtml = (text: string): string =>
	text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (match, name: string) => {
		if (name[0] === "#")
			return String.fromCodePoint(
				name[1]?.toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1)),
			);
		return ENTITIES[name] ?? match;
	});

/** HTML to the text a reader sees. */
export const textOf = (html: string): string =>
	decodeHtml(
		html
			.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
			// Inline tags join their text (Shiki's tokens); others separate it.
			.replace(/<\/?(span|a|em|strong|code|b|i|mark|kbd|sub|sup)\b[^>]*>/gi, "")
			.replace(/<[^>]+>/g, " ")
			.replace(/\s+/g, " "),
	).trim();

/** A slug function that suffixes repeats, like GitHub: `a`, `a-1`, `a-2`. */
export const slugger = (): ((text: string) => string) => {
	const seen = new Map<string, number>();
	return (text) => {
		const base =
			text
				.toLowerCase()
				.replace(/[^\p{L}\p{N}\s-]/gu, "")
				.trim()
				.replace(/\s+/g, "-") || "section";
		const n = seen.get(base) ?? 0;
		seen.set(base, n + 1);
		return n ? `${base}-${n}` : base;
	};
};

/** A fence's info string: ```ts [app/routes/index.ts] {2,4-5}``` → language, title, the rest. */
export const parseInfo = (info: string): { lang: string; title: string | null; meta: string } => {
	const [lang = "", ...rest] = info.trim().split(/\s+/);
	const meta = rest.join(" ");
	// The title runs to the bracket that closes its own, so `[app/routes/todos/[id].ts]` keeps `[id]`.
	const start = meta.indexOf("[");
	let end = -1;
	for (let i = start, depth = 0; start >= 0 && i < meta.length; i++) {
		if (meta[i] === "[") depth++;
		else if (meta[i] === "]" && --depth === 0) {
			end = i;
			break;
		}
	}
	if (end < 0) return { lang: lang.toLowerCase(), title: null, meta };
	return {
		lang: lang.toLowerCase(),
		title: meta.slice(start + 1, end) || null,
		meta: (meta.slice(0, start) + meta.slice(end + 1)).trim(),
	};
};

// Marks where each code block starts, so `<code-group>` can find its blocks.
const BLOCK = "<!--space:code-block-->";

const codeBlock = (lang: string, title: string | null, inner: string): string => {
	const label = title ?? lang;
	const head = label
		? `<div class="code-head"><span class="code-title">${escapeHtml(label)}</span>${title && lang ? `<span class="code-lang">${escapeHtml(lang)}</span>` : ""}</div>`
		: "";
	return `${BLOCK}<div class="code-block" data-lang="${escapeHtml(lang)}"${title ? ` data-title="${escapeHtml(title)}"` : ""}>${head}${inner}</div>`;
};

/**
 * A `mermaid` block: its source for spacefn-diagram to draw, and the same source highlighted,
 * hidden until the toggle beside the drawing shows it.
 */
const diagramFigure = (text: string, highlighted: string): string =>
	`<div class="diagram-figure"><pre class="diagram-source">${escapeHtml(text)}</pre>` +
	`<div class="diagram-code" hidden>${codeBlock("mermaid", null, highlighted).replace(BLOCK, "")}</div>` +
	`<div class="diagram-actions"><button type="button" class="diagram-toggle" aria-pressed="false">Source</button></div></div>`;

/** `<code-group>` around fenced blocks: one tab per block, named by its `[title]` or language. */
export const codeGroups = (html: string): string =>
	html.replace(/<code-group>([\s\S]*?)<\/code-group>/g, (_match, inner: string) => {
		const blocks = inner
			.split(BLOCK)
			.map((part) => part.trim())
			.filter((part) => part.startsWith('<div class="code-block"'));
		if (blocks.length === 0) return inner;
		const labels = blocks.map(
			(block) =>
				decodeHtml(/data-title="([^"]*)"/.exec(block)?.[1] ?? "") ||
				decodeHtml(/data-lang="([^"]*)"/.exec(block)?.[1] ?? "") ||
				"code",
		);
		const tabs = labels
			.map(
				(label, i) =>
					`<button type="button" role="tab" aria-selected="${i === 0}" data-label="${escapeHtml(label)}">${escapeHtml(label)}</button>`,
			)
			.join("");
		const panels = blocks
			.map((block, i) =>
				block.replace(
					'<div class="code-block"',
					`<div class="code-block" role="tabpanel"${i === 0 ? "" : " hidden"}`,
				),
			)
			.join("");
		return `<div class="code-group"><div class="code-tabs" role="tablist">${tabs}</div>${panels}</div>`;
	});

const ALERTS = {
	NOTE: "Note",
	TIP: "Tip",
	IMPORTANT: "Important",
	WARNING: "Warning",
	CAUTION: "Caution",
} as const;

/** GitHub's `> [!NOTE]` blockquotes, as callouts. `> [!TIP] Title` names one. */
export const alerts = (html: string): string =>
	html
		.replace(
			/<blockquote>\s*<p>\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*([^\n<]*)(?:\n|(?=<\/p>))/g,
			(_match, kind: keyof typeof ALERTS, title: string) =>
				`<blockquote class="callout callout-${kind.toLowerCase()}"><p class="callout-title">${title.trim() || ALERTS[kind]}</p><p>`,
		)
		.replace(/<p><\/p>/g, "");

/** Wraps tables so wide ones scroll on their own instead of the page. */
const wrapTables = (html: string): string =>
	html
		.replace(/<table>/g, '<div class="table-wrap"><table>')
		.replace(/<\/table>/g, "</table></div>");

const sectionsOf = (html: string): Section[] => {
	const sections: Section[] = [];
	const heading = /<h([23]) id="([^"]+)">([\s\S]*?)<\/h\1>/g;
	let last = 0;
	let current: { id: string | null; heading: string | null } = { id: null, heading: null };
	for (const match of html.matchAll(heading)) {
		sections.push({ ...current, text: textOf(html.slice(last, match.index)) });
		current = {
			id: match[2]!,
			heading: textOf(match[3]!.replace(/<a class="heading-anchor"[^>]*>#<\/a>/, "")),
		};
		last = match.index + match[0].length;
	}
	sections.push({ ...current, text: textOf(html.slice(last)) });
	return sections.filter((section) => section.heading || section.text);
};

export const THEMES = { light: "github-light", dark: "github-dark" } as const;
export const ALIASES: Readonly<Record<string, string>> = {
	sh: "bash",
	shell: "bash",
	zsh: "bash",
	console: "bash",
};
const PLAIN = new Set(["", "text", "txt", "plain"]);

/** Shiki, and the languages it can load. */
export interface Highlighter {
	/** The name Shiki knows a fence's language by, or null to show its code as plain lines. */
	readonly known: (lang: string) => string | null;
	/** Shiki, with these languages (as `known` names them) loaded. */
	readonly load: (langs: readonly string[]) => Promise<HighlighterCore>;
}

const highlight = (shiki: HighlighterCore, code: string, lang: string | null, meta: string) =>
	shiki.codeToHtml(code, {
		// Shiki's "text" is plain lines, for languages it doesn't know.
		lang: lang ?? "text",
		themes: THEMES,
		defaultColor: "light",
		meta: { __raw: meta },
		transformers: [
			transformerNotationDiff(),
			transformerNotationHighlight(),
			transformerNotationFocus(),
			transformerNotationErrorLevel(),
			transformerMetaHighlight(),
		],
	});

/** A `$…$` or `$$…$$` formula as MathML, which browsers draw without a script or a font. */
const math = (tex: string, display: boolean): string => {
	const mathml = temml.renderToString(tex.trim(), { displayMode: display, throwOnError: false });
	return display ? `<div class="math-display">${mathml}</div>\n` : mathml;
};

const mathExtension: MarkedExtension = {
	extensions: [
		{
			name: "mathBlock",
			level: "block",
			start: (src) => src.match(/^\$\$/m)?.index,
			tokenizer(src) {
				const match = /^\$\$([\s\S]+?)\$\$[ \t]*(?:\n+|$)/.exec(src);
				if (match) return { type: "mathBlock", raw: match[0], text: match[1]! };
				return undefined;
			},
			renderer: (token) => math(token.text as string, true),
		},
		{
			name: "mathInline",
			level: "inline",
			start: (src) => src.match(/(?<!\\)\$/)?.index,
			tokenizer(src) {
				// `$` then no space, a closing `$` with no space before it and no digit after: `$5 or $6` stays text.
				const match = /^\$(?!\s)((?:\\.|[^\\\n$])+?)(?<!\s)\$(?!\d)/.exec(src);
				if (match) return { type: "mathInline", raw: match[0], text: match[1]! };
				return undefined;
			},
			renderer: (token) => math(token.text as string, false),
		},
	],
};

/** Who wrote the Markdown: you (`"trusted"`), or a user (`"untrusted"`), whose HTML and links are cleaned. */
export type Trust = "trusted" | "untrusted";

/** Turns matches of `pattern` in a page's text into HTML: `@mentions`, `[[page links]]`, `OUT-12`. */
export interface InlineExtension<A = unknown, Ctx = unknown> {
	readonly _tag: "InlineExtension";
	readonly pattern: RegExp;
	/**
	 * Looks up every match on a page at once, so a page with fifty mentions makes one query,
	 * with the `context` the render was given.
	 */
	readonly resolve?: (
		matches: readonly string[],
		context: Ctx,
	) => ReadonlyMap<string, A> | Promise<ReadonlyMap<string, A>>;
	/** The HTML for one match. Escape what came from the page with `Markdown.escape`. */
	readonly render: (match: RegExpExecArray, found: A | undefined) => string;
}

/** A link of one scheme: `[@Ada](mention:mem_01…)` has the target `mem_01…` and the text `@Ada`. */
export interface SchemeLink {
	readonly target: string;
	readonly text: string;
}

/** Turns links of one scheme into HTML, in trusted and untrusted Markdown alike. */
export interface LinkExtension<A = unknown, Ctx = unknown> {
	readonly _tag: "LinkExtension";
	readonly scheme: string;
	/** Looks up every target on a page at once, keyed by target, with the render's `context`. */
	readonly resolve?: (
		links: readonly SchemeLink[],
		context: Ctx,
	) => ReadonlyMap<string, A> | Promise<ReadonlyMap<string, A>>;
	/** The HTML for one link. Escape what came from the page with `Markdown.escape`. */
	readonly render: (link: SchemeLink, found: A | undefined) => string;
}

/** Renders a fenced block of one language your way: ```` ```outpost-chart ````. */
export interface FenceExtension<Ctx = unknown> {
	readonly _tag: "FenceExtension";
	readonly lang: string;
	/** The HTML for one block, with the render's `context`. Escape what came from the page with `Markdown.escape`. */
	readonly render: (code: string, meta: string, context: Ctx) => string | Promise<string>;
}

export type Extension<Ctx = unknown> =
	| InlineExtension<any, Ctx>
	| LinkExtension<any, Ctx>
	| FenceExtension<Ctx>;

export interface RenderOptions {
	readonly trust: Trust;
	/** Put before every id the HTML carries (headings, footnotes), so a page's ids can't clash with yours. */
	readonly idPrefix: string;
	readonly extensions: readonly Extension<any>[];
	/** Handed to every extension's `resolve`, and to a fence's `render`. */
	readonly context?: unknown;
}

/** A rendered page. */
export interface Page {
	readonly html: string;
	/** The first `# heading`, if the page has one. */
	readonly title: string | null;
	readonly toc: readonly TocEntry[];
	readonly sections: readonly Section[];
	/** Whether the page has a `mermaid` block, so the page loads spacefn-diagram. */
	readonly diagrams: boolean;
}

// Raw HTML a user may write: tags with no attributes, which can't run script or restyle the page.
const SAFE_TAGS = new Set([
	"abbr",
	"b",
	"br",
	"cite",
	"del",
	"details",
	"dfn",
	"em",
	"hr",
	"i",
	"ins",
	"kbd",
	"mark",
	"q",
	"s",
	"samp",
	"small",
	"strong",
	"sub",
	"summary",
	"sup",
	"u",
	"var",
]);
const VOID_TAGS = new Set(["br", "hr"]);

/**
 * Raw HTML from an untrusted page: comments dropped, the safe tags kept bare (`<details open>`
 * keeps `open`), closing tags with no opening one dropped, and the rest shown as text.
 */
const cleanHtml = (open: string[], html: string): string =>
	html
		.replace(/<!--[\s\S]*?(?:-->|$)/g, "")
		.split(/(<[^>]*>?)/)
		.map((part, i) => {
			if (i % 2 === 0)
				return part.replace(/&(?!(?:#x[0-9a-f]+|#\d+|\w+);)|</gi, (c) =>
					c === "<" ? "&lt;" : "&amp;",
				);
			const tag = /^<(\/?)([a-z]+)(\s+open)?\s*\/?>$/i.exec(part);
			const name = tag?.[2]?.toLowerCase();
			if (!tag || !name || !SAFE_TAGS.has(name) || (tag[3] && name !== "details"))
				return escapeHtml(part);
			if (VOID_TAGS.has(name)) return tag[1] ? "" : `<${name}>`;
			if (!tag[1]) {
				open.push(name);
				return `<${name}${tag[3] ? " open" : ""}>`;
			}
			const at = open.lastIndexOf(name);
			if (at < 0) return "";
			// Closing an outer tag closes the ones still open inside it, as a browser would.
			return open
				.splice(at)
				.reverse()
				.map((inner) => `</${inner}>`)
				.join("");
		})
		.join("");

/** A link a user may write: http(s), mailto, or a path on this site. Null for `javascript:` and the like. */
const safeUrl = (url: string, schemes: ReadonlySet<string>): string | null => {
	// Browsers ignore control characters and whitespace in a scheme: `java\tscript:`.
	// oxlint-disable-next-line no-control-regex -- strips exactly those characters
	const plain = url.replace(/[\u0000- \u007f]/g, "");
	const scheme = /^([a-z][a-z\d+.-]*):/i.exec(plain)?.[1]?.toLowerCase();
	if (scheme === undefined) return url;
	return schemes.has(scheme) ? url : null;
};
const LINK_SCHEMES = new Set(["http", "https", "mailto"]);
const IMAGE_SCHEMES = new Set(["http", "https"]);
/** A link's percent-escapes undone, or the target as written when they don't decode. */
const decodeURIComponentSafe = (target: string) => {
	try {
		return decodeURIComponent(target);
	} catch {
		return target;
	}
};
const isExternal = (url: string) => /^(?:https?:)?\/\//i.test(url.trim());

const attr = (name: string, value: string | null | undefined) =>
	value ? ` ${name}="${escapeHtml(value)}"` : "";

/** The inline text of a page an inline extension may match: not inside code, links or raw HTML. */
const textTokens = function* (tokens: readonly Token[]): Generator<Tokens.Text> {
	for (const token of tokens) {
		if (
			token.type === "link" ||
			token.type === "codespan" ||
			token.type === "code" ||
			token.type === "html"
		)
			continue;
		if (token.type === "text" && !("tokens" in token && token.tokens)) yield token as Tokens.Text;
		if ("tokens" in token && token.tokens) yield* textTokens(token.tokens);
		if (token.type === "list")
			for (const item of (token as Tokens.List).items) yield* textTokens(item.tokens);
		if (token.type === "table") {
			const table = token as Tokens.Table;
			for (const cell of [...table.header, ...table.rows.flat()]) yield* textTokens(cell.tokens);
		}
	}
};

const INLINE = "spacefnInline";

/**
 * Splits text tokens at each extension's matches, then looks every match up at once.
 * Returns the lookups, by extension, for the renderer.
 */
const applyInline = async (
	tokens: readonly Token[],
	extensions: readonly InlineExtension[],
	context: unknown,
) => {
	const found = new Map<InlineExtension, ReadonlyMap<string, unknown>>();
	if (extensions.length === 0) return found;
	const seen = new Map<InlineExtension, Set<string>>(extensions.map((ext) => [ext, new Set()]));
	for (const token of textTokens(tokens)) {
		const parts: Token[] = [];
		const text = token.text;
		let last = 0;
		const matches = extensions
			.flatMap((ext) =>
				[
					...text.matchAll(
						new RegExp(ext.pattern.source, ext.pattern.flags.replace(/[gy]/g, "") + "g"),
					),
				].map((match) => ({ ext, match })),
			)
			.filter(({ match }) => match[0].length > 0)
			.sort((a, b) => a.match.index - b.match.index);
		for (const { ext, match } of matches) {
			if (match.index < last) continue;
			if (match.index > last)
				parts.push({
					type: "text",
					raw: text.slice(last, match.index),
					text: text.slice(last, match.index),
				});
			parts.push({ type: INLINE, raw: match[0], ext, match } as Token);
			seen.get(ext)!.add(match[0]);
			last = match.index + match[0].length;
		}
		if (parts.length === 0) continue;
		if (last < text.length)
			parts.push({ type: "text", raw: text.slice(last), text: text.slice(last) });
		(token as { tokens?: Token[] }).tokens = parts;
	}
	await Promise.all(
		extensions.map(async (ext) => {
			const matches = [...seen.get(ext)!];
			if (ext.resolve && matches.length > 0) found.set(ext, await ext.resolve(matches, context));
		}),
	);
	return found;
};

/**
 * GitHub's footnotes: `[^note]` refers to the `[^note]: text` defined anywhere on the page, and
 * the notes, numbered as first referred to, follow the page. Their ids are those numbers, never
 * the labels a user wrote.
 */
const footnotes = (idPrefix: string) => {
	const defined = new Map<string, Token[]>();
	const numbered = new Map<string, number>();
	const extension: MarkedExtension = {
		extensions: [
			{
				name: "footnoteDefinition",
				level: "block",
				start: (src) => src.match(/^\[\^[^\]\s]+\]:/m)?.index,
				tokenizer(src) {
					// Its first line, then the lines indented under it, blank lines between them included.
					const match =
						/^\[\^([^\]\s]+)\]:[ \t]*([^\n]*(?:\n+(?:[ ]{2,}|\t)[^\n]*)*)(?:\n+|$)/.exec(src);
					if (!match) return undefined;
					const label = match[1]!.toLowerCase();
					const body = match[2]!.replace(/^(?:[ ]{2,4}|\t)/gm, "");
					const tokens = this.lexer.blockTokens(body, []);
					if (!defined.has(label)) defined.set(label, tokens);
					return { type: "footnoteDefinition", raw: match[0], tokens: [] };
				},
				renderer: () => "",
			},
			{
				name: "footnoteRef",
				level: "inline",
				start: (src) => src.match(/\[\^/)?.index,
				tokenizer(src) {
					const match = /^\[\^([^\]\s]+)\]/.exec(src);
					const label = match?.[1]?.toLowerCase();
					if (!match || !label || !defined.has(label)) return undefined;
					const first = !numbered.has(label);
					if (first) numbered.set(label, numbered.size + 1);
					return { type: "footnoteRef", raw: match[0], n: numbered.get(label)!, first };
				},
				renderer: ({ n, first }) =>
					`<sup><a href="#${idPrefix}fn-${n}"${first ? ` id="${idPrefix}fnref-${n}"` : ""} class="footnote-ref">${n}</a></sup>`,
			},
		],
	};
	/** The notes a page referred to, in their order, each with a link back. */
	const section = (parse: (tokens: Token[]) => string): string => {
		if (numbered.size === 0) return "";
		const notes = [...numbered].map(([label, n]) => {
			const back = ` <a href="#${idPrefix}fnref-${n}" class="footnote-back" aria-label="Back to reference ${n}">↩</a>`;
			const html = parse(defined.get(label)!).trimEnd();
			const inner = html.endsWith("</p>") ? `${html.slice(0, -4)}${back}</p>` : html + back;
			return `<li id="${idPrefix}fn-${n}">${inner}</li>`;
		});
		return `<section class="footnotes" aria-label="Footnotes"><ol>${notes.join("")}</ol></section>\n`;
	};
	return { extension, section, defined };
};

/** Renders Markdown with the given Shiki and options. */
export const render = async (
	source: string,
	highlighter: Highlighter,
	options: RenderOptions,
): Promise<Page> => {
	const { trust, idPrefix, extensions, context } = options;
	const untrusted = trust === "untrusted";
	const slug = slugger();
	const toc: TocEntry[] = [];
	let title: string | null = null;
	let diagrams = false;
	const openTags: string[] = [];
	const inline = extensions.filter((ext): ext is InlineExtension => ext._tag === "InlineExtension");
	const fences = new Map(
		extensions
			.filter((ext): ext is FenceExtension => ext._tag === "FenceExtension")
			.map((ext) => [ext.lang.toLowerCase(), ext]),
	);
	const links = new Map(
		extensions
			.filter((ext): ext is LinkExtension => ext._tag === "LinkExtension")
			.map((ext) => [ext.scheme.toLowerCase(), ext]),
	);
	const claimed = new Map<LinkExtension, Map<string, SchemeLink>>();
	const linkFound = new Map<LinkExtension, ReadonlyMap<string, unknown>>();
	/** The extension that claims a link's scheme, and the link's target. */
	const claim = (href: string) => {
		const match = /^([a-z][a-z\d+.-]*):(.*)$/is.exec(href.trim());
		const ext = match && links.get(match[1]!.toLowerCase());
		return ext ? { ext, target: decodeURIComponentSafe(match[2]!) } : undefined;
	};
	const fenced = new Map<Tokens.Code, string>();
	let found = new Map<InlineExtension, ReadonlyMap<string, unknown>>();
	let shiki: HighlighterCore | undefined;

	const notes = footnotes(idPrefix);
	const marked = new Marked({ gfm: true });
	marked.use(notes.extension, mathExtension, {
		extensions: [
			{
				name: INLINE,
				renderer(token) {
					const ext = token.ext as InlineExtension;
					return ext.render(token.match as RegExpExecArray, found.get(ext)?.get(token.raw));
				},
			},
		],
		renderer: {
			code(token: Tokens.Code) {
				const info = parseInfo(token.lang ?? "");
				const custom = fenced.get(token);
				if (custom !== undefined) return custom;
				if (info.lang === "math") return math(token.text, true);
				const known = highlighter.known(info.lang);
				if (info.lang === "mermaid") {
					diagrams = true;
					return diagramFigure(token.text, highlight(shiki!, token.text, known, ""));
				}
				return codeBlock(info.lang, info.title, highlight(shiki!, token.text, known, info.meta));
			},
			heading({ tokens, depth }: Tokens.Heading) {
				const inner = this.parser.parseInline(tokens);
				const text = textOf(inner);
				if (depth === 1) {
					title ??= text;
					return `<h1>${inner}</h1>\n`;
				}
				const id = idPrefix + slug(text);
				if (depth === 2 || depth === 3) toc.push({ depth, text, id });
				return `<h${depth} id="${id}"><a class="heading-anchor" href="#${id}" aria-hidden="true" tabindex="-1">#</a>${inner}</h${depth}>\n`;
			},
			link({ href, title: hint, tokens, text }: Tokens.Link) {
				const scheme = claim(href);
				if (scheme) {
					const link = { target: scheme.target, text };
					return scheme.ext.render(link, linkFound.get(scheme.ext)?.get(link.target));
				}
				if (!untrusted) return false;
				const inner = this.parser.parseInline(tokens);
				const url = safeUrl(href, LINK_SCHEMES);
				if (url === null) return inner;
				const out = isExternal(url)
					? ' rel="nofollow ugc noopener noreferrer" target="_blank"'
					: "";
				return `<a${attr("href", url)}${attr("title", hint)}${out}>${inner}</a>`;
			},
			...(untrusted && {
				html: ({ text }: Tokens.HTML | Tokens.Tag) => cleanHtml(openTags, text),
				image({ href, title: hint, text }: Tokens.Image) {
					const url = safeUrl(href, IMAGE_SCHEMES);
					if (url === null) return escapeHtml(text);
					return `<img${attr("src", url)} alt="${escapeHtml(text)}"${attr("title", hint)} loading="lazy">`;
				},
			}),
		},
	});

	const tokens = marked.lexer(source);
	// Load the languages the page uses, and run the async extensions, before rendering, which is synchronous.
	const langs = new Set<string>();
	const custom: Promise<void>[] = [];
	// The notes' tokens, kept apart until the notes follow the page.
	const trees = [tokens, ...notes.defined.values()];
	const visit = (token: Token) => {
		if (token.type === "link") {
			const link = token as Tokens.Link;
			const scheme = claim(link.href);
			if (!scheme) return;
			const seen = claimed.get(scheme.ext) ?? new Map<string, SchemeLink>();
			claimed.set(scheme.ext, seen);
			if (!seen.has(scheme.target))
				seen.set(scheme.target, { target: scheme.target, text: link.text });
			return;
		}
		if (token.type !== "code") return;
		const code = token as Tokens.Code;
		const info = parseInfo(code.lang ?? "");
		const fence = fences.get(info.lang);
		if (fence) {
			custom.push(
				Promise.resolve(fence.render(code.text, info.meta, context)).then((html) => {
					fenced.set(code, html);
				}),
			);
			return;
		}
		const name = highlighter.known(info.lang);
		if (name && !PLAIN.has(name)) langs.add(name);
	};
	// walkTokens returns the results of async walkers; this one is synchronous.
	for (const tree of trees) void marked.walkTokens(tree, visit);
	[shiki, found] = await Promise.all([
		highlighter.load([...langs]),
		applyInline(trees.flat(), inline, context),
		Promise.all(custom),
		Promise.all(
			[...claimed].map(async ([ext, seen]) => {
				if (ext.resolve) linkFound.set(ext, await ext.resolve([...seen.values()], context));
			}),
		),
	]);

	let html = marked.parser(tokens) + notes.section((note) => marked.parser(note));
	if (untrusted)
		html += openTags
			.reverse()
			.map((name) => `</${name}>`)
			.join("");
	html = wrapTables(alerts(codeGroups(html))).replaceAll(BLOCK, "");
	return { html, title, toc, sections: sectionsOf(html), diagrams };
};
