/**
 * Reads HTML into {@link Node}s, so markup a trusted renderer made (such as
 * `spacefn-docs/markdown`'s) can be drawn with Effect UI's `h`, which has no
 * raw HTML: the same nodes are written on the server and built on the client.
 *
 * It reads well-formed markup, not any page: no implied end tags, and
 * `<script>` and `<style>` are left out with what they hold.
 */
import { VOID_TAGS, type Child, type Node } from "./node.ts";

const NAMED: Readonly<Record<string, string>> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
	shy: "­",
	copy: "©",
	reg: "®",
	trade: "™",
	hellip: "…",
	mdash: "—",
	ndash: "–",
	lsquo: "‘",
	rsquo: "’",
	ldquo: "“",
	rdquo: "”",
	laquo: "«",
	raquo: "»",
	middot: "·",
	bull: "•",
	times: "×",
	divide: "÷",
	deg: "°",
	plusmn: "±",
	euro: "€",
	pound: "£",
	yen: "¥",
	cent: "¢",
	sect: "§",
	para: "¶",
	larr: "←",
	rarr: "→",
	uarr: "↑",
	darr: "↓",
	harr: "↔",
	ensp: " ",
	emsp: " ",
	thinsp: " ",
	zwnj: "‌",
	zwj: "‍",
};

/** Text with its character references read: `&amp;` is `&`. An unknown name stays as written. */
export const decodeEntities = (text: string): string =>
	text.includes("&")
		? text.replace(/&(#\d+|#x[\da-f]+|[a-z][a-z\d]*);/gi, (whole, ref: string) => {
				if (ref[0] !== "#") return NAMED[ref] ?? whole;
				const code =
					ref[1] === "x" || ref[1] === "X"
						? parseInt(ref.slice(2), 16)
						: parseInt(ref.slice(1), 10);
				return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "�";
			})
		: text;

const SKIPPED: ReadonlySet<string> = new Set(["script", "style"]);
const ATTR = /\s*([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/y;

/**
 * What to draw for an element in place of its nodes, given its markup as written,
 * such as a mount that owns it. `undefined` reads it as nodes.
 */
export type Replace = (
	tag: string,
	attrs: Readonly<Record<string, string>>,
	markup: string,
) => Child | undefined;

interface Open {
	readonly tag: string;
	readonly attrs: Record<string, string>;
	readonly children: Child[];
	readonly start: number;
}

/** The nodes `html` holds. */
export const parseHtml = (html: string, replace?: Replace): Child[] => {
	const root: Child[] = [];
	const stack: Open[] = [];
	const add = (child: Child) => (stack.at(-1)?.children ?? root).push(child);
	const close = (open: Open, end: number) => {
		const replaced = replace?.(open.tag, open.attrs, html.slice(open.start, end));
		add(replaced ?? ({ tag: open.tag, attrs: open.attrs, children: open.children } satisfies Node));
	};
	let at = 0;
	while (at < html.length) {
		const lt = html.indexOf("<", at);
		const textEnd = lt === -1 ? html.length : lt;
		if (textEnd > at) add(decodeEntities(html.slice(at, textEnd)));
		if (lt === -1) break;
		at = lt;
		if (html.startsWith("<!--", at)) {
			const end = html.indexOf("-->", at + 4);
			at = end === -1 ? html.length : end + 3;
			continue;
		}
		if (html[at + 1] === "!" || html[at + 1] === "?") {
			const end = html.indexOf(">", at);
			at = end === -1 ? html.length : end + 1;
			continue;
		}
		const closing = /^<\/([a-zA-Z][^\s/>]*)\s*>/.exec(html.slice(at, at + 64));
		if (closing) {
			const tag = closing[1]!;
			let index = stack.length - 1;
			while (index >= 0 && stack[index]!.tag.toLowerCase() !== tag.toLowerCase()) index--;
			at += closing[0].length;
			if (index === -1) continue;
			// Elements left open inside it end with it.
			while (stack.length > index) close(stack.pop()!, at);
			continue;
		}
		const name = /^<([a-zA-Z][^\s/>]*)/.exec(html.slice(at, at + 64));
		if (!name) {
			add("<");
			at += 1;
			continue;
		}
		const tag = name[1]!;
		const start = at;
		at += name[0].length;
		const attrs: Record<string, string> = {};
		for (;;) {
			ATTR.lastIndex = at;
			const attr = ATTR.exec(html);
			if (!attr) break;
			attrs[attr[1]!] = decodeEntities(attr[2] ?? attr[3] ?? attr[4] ?? "");
			at = ATTR.lastIndex;
		}
		const end = /\s*(\/?)>/y;
		end.lastIndex = at;
		const ended = end.exec(html);
		at = ended ? end.lastIndex : html.length;
		const lower = tag.toLowerCase();
		if (SKIPPED.has(lower)) {
			const after = html.toLowerCase().indexOf(`</${lower}`, at);
			at = after === -1 ? html.length : html.indexOf(">", after) + 1 || html.length;
			continue;
		}
		const open: Open = { tag, attrs, children: [], start };
		if (VOID_TAGS.has(lower) || ended?.[1] === "/") close(open, at);
		else stack.push(open);
	}
	while (stack.length > 0) close(stack.pop()!, html.length);
	return root;
};
