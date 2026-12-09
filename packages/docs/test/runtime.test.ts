import typescript from "shiki/langs/typescript.mjs";
import { describe, expect, expectTypeOf, test } from "vitest";

import { Markdown } from "../src/runtime.ts";

const strip = (html: string) => html.replace(/<span[^>]*>|<\/span>/g, "");
const plain = Markdown.make();
const untrusted = (source: string) => plain.render(source).then((page) => page.html);

describe("Markdown.make untrusted", () => {
	test("shows raw HTML as text, but for bare safe tags", async () => {
		const html = await untrusted(
			'<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\nHi <b onclick="x">b</b> <kbd>Ctrl</kbd> <sub>2</sub>\n',
		);
		expect(html).not.toMatch(/<script|<img|<b /);
		expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
		expect(html).toContain("&lt;b onclick=&quot;x&quot;&gt;b");
		expect(html).toContain("<kbd>Ctrl</kbd> <sub>2</sub>");
	});

	test("keeps <details open> and closes what a page left open", async () => {
		const html = await untrusted(
			"<details open><summary>More</summary>\n\nBody\n\n</details>\n\n<details>\n",
		);
		expect(html).toContain("<details open><summary>More</summary>");
		expect(html).toContain("<p>Body</p>\n</details>");
		expect(html).toMatch(/<details>\s*<\/details>\s*$/);
	});

	test("drops comments and a safe closing tag that opens nothing", async () => {
		const html = await untrusted("a</div></details> <!-- secret --> b\n");
		expect(html).toBe("<p>a&lt;/div&gt;  b</p>\n");
	});

	test("drops links and images that aren't http(s), mailto or a path", async () => {
		const html = await untrusted(
			"[a](javascript:alert(1)) [b](JaVaScRiPt:x) [c](data:text/html,x) [d](vbscript:x) ![e](data:image/png;base64,x) ![f](javascript:x)\n",
		);
		expect(html).toBe("<p>a b c d e f</p>\n");
	});

	test("opens outbound links in a new tab with rel nofollow ugc noopener noreferrer", async () => {
		const html = await untrusted(
			"[out](https://x.dev) [in](/docs) [mail](mailto:a@b.c) <https://auto.dev>\n",
		);
		expect(html).toContain(
			'<a href="https://x.dev" rel="nofollow ugc noopener noreferrer" target="_blank">out</a>',
		);
		expect(html).toContain('<a href="/docs">in</a>');
		expect(html).toContain('<a href="mailto:a@b.c">mail</a>');
		expect(html).toContain('href="https://auto.dev" rel="nofollow ugc noopener noreferrer"');
	});

	test("prefixes heading and footnote ids with user-content-", async () => {
		const page = await plain.render("## Setup\n\nSee[^1].\n\n[^1]: A note.\n");
		expect(page.toc).toEqual([{ depth: 2, text: "Setup", id: "user-content-setup" }]);
		expect(page.html).toContain('<h2 id="user-content-setup">');
		expect(page.html).toContain('href="#user-content-fn-1" id="user-content-fnref-1"');
		expect(page.html).toContain('<li id="user-content-fn-1">');
	});

	test("keeps raw HTML in trusted mode, with no id prefix unless given", async () => {
		const page = await plain.render('## A\n\n<div class="x">y</div>\n', { trust: "trusted" });
		expect(page.html).toContain('<h2 id="a">');
		expect(page.html).toContain('<div class="x">y</div>');
		const prefixed = await plain.render("## A\n", { idPrefix: "c7-" });
		expect(prefixed.toc[0]!.id).toBe("c7-a");
	});
});

describe("Markdown.make renders GitHub's Markdown", () => {
	test("numbers footnotes as first referred to, after the page, with links back", async () => {
		const html = await untrusted(
			"One[^b] two[^a] again[^b].\n\n[^a]: First.\n[^b]: Second,\n    over two lines.\n\nAfter.\n",
		);
		expect(html).toContain(
			'One<sup><a href="#user-content-fn-1" id="user-content-fnref-1" class="footnote-ref">1</a></sup>',
		);
		expect(html).toContain('two<sup><a href="#user-content-fn-2" id="user-content-fnref-2"');
		// A second reference to a note links to it, without repeating the first one's id.
		expect(html).toContain(
			'again<sup><a href="#user-content-fn-1" class="footnote-ref">1</a></sup>',
		);
		expect(html.indexOf("<p>After.</p>")).toBeLessThan(html.indexOf('<section class="footnotes"'));
		expect(html).toMatch(
			/<li id="user-content-fn-1"><p>Second,\nover two lines\. <a href="#user-content-fnref-1" class="footnote-back"/,
		);
		expect(html).toContain('<li id="user-content-fn-2"><p>First.');
	});

	test("leaves a reference to a note never defined as text", async () => {
		expect(await untrusted("See[^nope].\n")).toBe("<p>See[^nope].</p>\n");
	});

	test("never puts a footnote's label in its HTML", async () => {
		const html = await untrusted('x[^"><img/src=x>]\n\n[^"><img/src=x>]: y\n');
		expect(html).not.toContain("<img");
	});

	test("renders $math$ and $$math$$ as MathML, leaving prices alone", async () => {
		const html = await untrusted(
			"Area $\\pi r^2$, costs $5 or $6.\n\n$$\n\\frac{1}{2}\n$$\n\n```math\nx^2\n```\n",
		);
		expect(html).toContain("<math><mrow><mi>π</mi>");
		expect(html).toContain("costs $5 or $6.");
		expect(html.match(/<div class="math-display"><math display="block"/g)).toHaveLength(2);
	});

	test("doesn't let math run what it can't trust", async () => {
		const html = await untrusted("$\\href{javascript:alert(1)}{x}$\n");
		expect(html).not.toMatch(/href=|<a/);
	});

	test("highlights the languages it was made with, others as plain lines", async () => {
		const md = Markdown.make({ languages: [typescript] });
		const html = await md
			.render("```ts\nconst a = 1;\n```\n\n```py\nx = 1\n```\n")
			.then((p) => p.html);
		expect(html).toMatch(
			/<div class="code-block" data-lang="ts">[\s\S]*?<span style="color:#D73A49;--shiki-dark:#F97583">const<\/span>/,
		);
		expect(html).toContain(
			'data-lang="py"><div class="code-head"><span class="code-title">py</span></div><pre class="shiki shiki-themes github-light github-dark"',
		);
		expect(strip(html)).toContain("<code>x = 1</code>");
	});

	test("draws mermaid blocks, alerts and task lists", async () => {
		const page = await plain.render(
			"```mermaid\nflowchart LR\n  A --> B\n```\n\n> [!TIP]\n> Yes.\n\n- [x] done\n",
		);
		expect(page.diagrams).toBe(true);
		expect(page.html).toContain('<pre class="diagram-source">flowchart LR\n  A --&gt; B</pre>');
		expect(page.html).toContain('<blockquote class="callout callout-tip">');
		expect(page.html).toContain('<input checked="" disabled="" type="checkbox">');
	});
});

describe("Markdown extensions", () => {
	const Mention = Markdown.inline<string>({
		pattern: /(?<![\w@])@(\w+)/,
		resolve: (names) => {
			calls.push(names);
			return new Map([["@ann", "Ann <Lee>"]]);
		},
		render: (match, name) =>
			name
				? `<a class="mention" href="/u/${match[1]}">${Markdown.escape(name)}</a>`
				: Markdown.escape(match[0]),
	});
	const Issue = Markdown.inline({
		pattern: /\bOUT-\d+\b/,
		render: (match) => `<a href="/issues/${match[0]}">${match[0]}</a>`,
	});
	const Chart = Markdown.fence("outpost-chart", {
		render: async (code, meta) =>
			`<figure data-meta="${Markdown.escape(meta)}">${Markdown.escape(code)}</figure>`,
	});
	const calls: (readonly string[])[] = [];
	const md = Markdown.make({ extensions: [Mention, Issue, Chart] });

	test("look up every match on a page at once, and skip code, links and emails", async () => {
		calls.length = 0;
		const page = await md.render(
			"Hi @ann and @bob, @ann again, see OUT-12.\n\n`@code` [@link](/x) a@b.com\n\n- **@ann** in a list\n",
		);
		expect(calls).toEqual([["@ann", "@bob"]]);
		expect(page.html).toContain(
			'Hi <a class="mention" href="/u/ann">Ann &lt;Lee&gt;</a> and @bob, <a class="mention" href="/u/ann">',
		);
		expect(page.html).toContain('see <a href="/issues/OUT-12">OUT-12</a>.');
		expect(page.html).toContain("<code>@code</code>");
		expect(page.html).toContain('<a href="/x">@link</a>');
		expect(page.html).not.toContain('href="/u/b"');
		expect(page.html).toContain('<strong><a class="mention" href="/u/ann">');
	});

	test("match in footnotes and tables too", async () => {
		const page = await md.render("x[^1]\n\n| who |\n| --- |\n| OUT-3 |\n\n[^1]: By OUT-4.\n");
		expect(page.html).toContain('<td><a href="/issues/OUT-3">OUT-3</a></td>');
		expect(page.html).toContain('By <a href="/issues/OUT-4">OUT-4</a>.');
	});

	test("render a declared fence their way, awaiting it", async () => {
		const page = await md.render("```outpost-chart {bar}\n<b>1</b>\n```\n");
		expect(page.html).toBe('<figure data-meta="{bar}">&lt;b&gt;1&lt;/b&gt;</figure>');
	});
});

describe("Markdown link extensions and context", () => {
	interface Tenant {
		readonly name: string;
		readonly members: (ids: readonly string[]) => ReadonlyMap<string, string>;
	}
	const asked: (readonly string[])[] = [];
	const Member = Markdown.link<string, Tenant>("mention", {
		resolve: (links, tenant) => {
			asked.push(links.map((link) => `${link.target}=${link.text}`));
			return tenant.members(links.map((link) => link.target));
		},
		render: (link, name) =>
			`<a class="mention" data-id="${Markdown.escape(link.target)}">@${Markdown.escape(name ?? link.text)}</a>`,
	});
	const Tag = Markdown.inline<string, Tenant>({
		pattern: /#([a-z]+)/,
		resolve: (tags, tenant) => new Map(tags.map((tag) => [tag, `${tenant.name}${tag}`])),
		render: (match, found) => `<b>${Markdown.escape(found ?? match[0])}</b>`,
	});
	const Chart = Markdown.fence<Tenant>("chart", {
		render: (code, _meta, tenant) =>
			`<figure>${Markdown.escape(`${tenant.name}:${code.trim()}`)}</figure>`,
	});
	const md = Markdown.make({ extensions: [Member, Tag, Chart] });
	const acme: Tenant = {
		name: "acme",
		members: (ids) => new Map(ids.filter((id) => id === "mem_1").map((id) => [id, "Ada <L>"])),
	};

	test("claim links of their scheme, untrusted and trusted, looked up once with the context", async () => {
		asked.length = 0;
		const body =
			"Hi [@Ada](mention:mem_1), [@Ada](mention:mem_1) and [@Gone](mention:mem_2), #ops\n\n[x](javascript:alert(1)) [y](https://e.com)\n\n```chart\n1\n```\n";
		const page = await md.render(body, { context: acme });
		expect(asked).toEqual([["mem_1=@Ada", "mem_2=@Gone"]]);
		expect(page.html).toContain('Hi <a class="mention" data-id="mem_1">@Ada &lt;L&gt;</a>');
		expect(page.html).toContain('<a class="mention" data-id="mem_2">@@Gone</a>');
		expect(page.html).toContain("<b>acme#ops</b>");
		expect(page.html).toContain("<figure>acme:1</figure>");
		expect(page.html).not.toContain("javascript");
		expect(page.html).toContain('<a href="https://e.com" rel="nofollow ugc noopener noreferrer"');
		const trusted = await md.render("[@Ada](mention:mem_1) [x](/y)", {
			context: acme,
			trust: "trusted",
		});
		expect(trusted.html).toContain('<a class="mention" data-id="mem_1">@Ada &lt;L&gt;</a>');
		expect(trusted.html).toContain('<a href="/y">x</a>');
	});

	test("ask for the context their extensions need", () => {
		// @ts-expect-error: Member and Tag need a Tenant
		expectTypeOf(md.render).toBeCallableWith("x");
		const plain = Markdown.make({ extensions: [Markdown.fence("x", { render: (c) => c })] });
		expectTypeOf(plain.render).toBeCallableWith("x");
	});
});
