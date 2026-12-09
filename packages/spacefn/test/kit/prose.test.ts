import { Effect, Schema } from "effect";
import { Html as EffectHtml, HtmlServer } from "effect/ui/html";
import { describe, expect, it } from "vitest";

import type { TrustedHtml } from "../../src/html.ts";
import { prose } from "../../src/kit/builders.ts";
import { parseHtml } from "../../src/kit/core/parse.ts";

const render = async (view: (h: EffectHtml.H<string>) => unknown) => {
	const C = EffectHtml.component({ name: "Case", model: Schema.Null, message: Schema.String }).make(
		{ init: () => null, update: {}, view: (h) => view(h) as never },
	);
	return (await Effect.runPromise(HtmlServer.renderToHtml(C, {}))).html;
};

const strip = (html: string) => html.replace(/<!--[^>]*-->/g, "");

describe("Ui.prose with html", () => {
	it("draws rendered markup as elements, not as text", async () => {
		const html =
			'<h2 id="a">Tea &amp; cake</h2>\n<p>A <a href="/x" title="&quot;x&quot;">link</a><br>and <code>&lt;b&gt;</code>&nbsp;&#x2014;</p>' +
			'<svg viewBox="0 0 2 2"><path d="M0 0"/></svg><input type="checkbox" checked disabled>';
		const out = strip(await render((h) => prose(h, { html: html as TrustedHtml })));
		expect(out).toContain('<div class="prose"><h2 id="a">Tea &amp; cake</h2>');
		expect(out).toContain(
			'<a href="/x" title="&quot;x&quot;">link</a><br>and <code>&lt;b&gt;</code> —</p>',
		);
		expect(out).toContain('<svg viewBox="0 0 2 2"><path d="M0 0"></path></svg>');
		expect(out).toContain("<input");
	});

	it("leaves diagrams and formulas to a mount, and drops script", async () => {
		const html =
			'<p>x</p><div class="diagram-figure"><pre class="diagram-source">graph TD</pre></div>' +
			'<math><mi>x</mi></math><script>alert(1)</script><a href="javascript:alert(1)">y</a>';
		const out = strip(await render((h) => prose(h, { html: html as TrustedHtml })));
		expect(out).toContain(
			'<p>x</p><div class="prose-markup"></div><span class="prose-markup"></span>',
		);
		expect(out).not.toContain("alert(1)</");
		expect(out).toContain('<a href="#">y</a>');
	});

	it("reads unclosed and stray tags without losing text", () => {
		expect(parseHtml("<p>a <b>b</p>c</i> 1 < 2")).toEqual([
			{ tag: "p", attrs: {}, children: ["a ", { tag: "b", attrs: {}, children: ["b"] }] },
			"c",
			" 1 ",
			"<",
			" 2",
		]);
	});

	it("takes only trusted html", async () => {
		// @ts-expect-error a plain string isn't TrustedHtml
		await render((h) => prose(h, { html: "<p>x</p>" }));
	});
});
