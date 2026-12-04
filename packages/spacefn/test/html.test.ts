import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { escapeHtml, html, js, once, raw } from "../src/html.ts";
import { Endpoint } from "../src/http/route.ts";
import { testApp } from "../src/testing.ts";

describe("html", () => {
	it("escapes interpolated text and attribute values", () => {
		const name = `<script>alert("x")</script> & 'friends'`;
		expect(String(html`<p>${name}</p>`)).toBe(
			"<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;friends&#39;</p>",
		);
		const value = `" onmouseover="steal()`;
		expect(String(html`<a href="/x?q=${value}"></a>`)).toContain(
			"&quot; onmouseover=&quot;steal()",
		);
	});

	it("passes raw() and nested templates through once", () => {
		expect(String(html`<div>${raw("<b>bold</b>")}</div>`)).toBe("<div><b>bold</b></div>");
		const inner = html`<i>${"a<b"}</i>`;
		expect(String(html`<p>${inner}</p>`)).toBe("<p><i>a&lt;b</i></p>");
	});

	it("joins arrays, renders numbers and drops empty values", () => {
		const items = ["one", "two"].map((item) => html`<li>${item}</li>`);
		// The formatter may reflow templates, so compare without whitespace.
		const list = String(
			html`<ul>
				${items}
			</ul>`,
		).replace(/\s+/g, "");
		expect(list).toBe("<ul><li>one</li><li>two</li></ul>");
		expect(String(html`<p>${null}${undefined}${false}${0}</p>`)).toBe("<p>0</p>");
	});

	it("outputs once(...) only where its markup first appears, however deep", () => {
		const script = () => once(html`<script src="/a.js"></script>`);
		const widget = (n: number) => html`${script()}<b>${n}</b>`;
		expect(
			String(
				html`<div>
					${widget(1)}
					<p>${[widget(2), widget(3)]}</p>
				</div>`,
			).replace(/\s+/g, ""),
		).toBe('<div><scriptsrc="/a.js"></script><b>1</b><p><b>2</b><b>3</b></p></div>');
		// Each output starts afresh: building a part twice doesn't drop it from the second.
		const part = widget(4);
		expect(String(part)).toBe(String(part));
	});

	it("keys once(key, markup) by the key, and escapes text in it", () => {
		const a = once("style", html`<link href="/a.css" />`);
		const b = once("style", "<b>");
		expect(String(html`${b}${a}`)).toBe("&lt;b&gt;");
		expect(String(html`${once("x", null)}${once("x", "y")}`)).toBe("");
	});

	it("drops a once(...) nested in another that repeats", () => {
		const inner = once(html`<i>i</i>`);
		expect(String(html`${once(html`<b>${inner}</b>`)}${inner}`)).toBe("<b><i>i</i></b>");
	});

	it("escapes the five characters that matter", () => {
		expect(escapeHtml(`&<>"'`)).toBe("&amp;&lt;&gt;&quot;&#39;");
	});

	it("writes js(...) values as literals a Datastar expression can't break out of", () => {
		const unescape = (text: string) =>
			text
				.replaceAll("&quot;", '"')
				.replaceAll("&#39;", "'")
				.replaceAll("&lt;", "<")
				.replaceAll("&gt;", ">")
				.replaceAll("&amp;", "&");
		const hostile = [
			`'); alert(1); ('`,
			`"; $admin = true; "`,
			"@post('/delete')",
			"</script><b>",
			"\u{1F595}JS_DS\u{1F680}evil()\u{1F595}JS_DS\u{1F680}",
			"line\u2028break",
		];
		for (const value of hostile) {
			const attribute = String(html`<b data-on:click="$x = ${js(value)}"></b>`);
			const expression = unescape(/data-on:click="([^"]*)"/.exec(attribute)?.[1] ?? "");
			expect(expression).toMatch(/^\$x = "[\x20-\x7e]*"$/);
			expect(expression.slice(5)).not.toMatch(/[$@']/);
			expect(JSON.parse(expression.slice(5))).toBe(value);
		}
		expect(String(js({ id: 1, tags: ["a"] }))).toBe(
			"{&quot;id&quot;:1,&quot;tags&quot;:[&quot;a&quot;]}",
		);
		expect(String(js(undefined))).toBe("undefined");
	});

	it("is served as text/html from a route", async () => {
		const app = testApp({
			routes: [
				{
					path: "/hi",
					params: [],
					file: "app/routes/hi.ts",
					module: {
						default: Endpoint.get({ access: "anyone" }).handle(() =>
							Effect.succeed(html`<p>${"hi"}</p>`),
						),
					},
				},
			],
		});
		const response = await app.fetch("/hi");
		expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
		expect(await response.text()).toBe("<p>hi</p>");
		await app.dispose();
	});
});
