import { describe, expect, test } from "vitest";
import { TextDocument } from "vscode-languageserver-textdocument";

import { kitCompletions, kitContext, kitHover } from "./assist";
import type { KitCatalog } from "./catalog";

const kit: KitCatalog = {
	classes: new Map([
		[
			"ui-button",
			{
				name: "ui-button",
				variants: ["ghost", "outline"],
				sizes: ["sm"],
				description: "A button.",
			},
		],
		["ui-badge", { name: "ui-badge", variants: ["soft"], sizes: [] }],
		["ui-button-icon", { name: "ui-button-icon", variants: [], sizes: [] }],
	]),
	tokens: new Map(),
};

/** Text with `|` marking the cursor. */
const at = (marked: string) => ({ text: marked.replace("|", ""), offset: marked.indexOf("|") });

describe("kitContext", () => {
	test("finds a class list and variant values in html templates", () => {
		const cls = at('html`<button class="ui-b|">`');
		expect(kitContext(cls.text, cls.offset)).toMatchObject({
			kind: "class",
			start: cls.offset - 4,
		});
		const value = at('html`<button class="ui-button x" data-variant="g|">`');
		expect(kitContext(value.text, value.offset)).toMatchObject({
			kind: "variant",
			classes: ["ui-button"],
		});
		const size = at('html`<button data-size="|" class="ui-badge">`');
		expect(kitContext(size.text, size.offset)).toMatchObject({
			kind: "size",
			classes: ["ui-badge"],
		});
	});

	test("finds classes and values in Effect UI builders", () => {
		const cls = at('h.button.class("ui-form", "ui-|")');
		expect(kitContext(cls.text, cls.offset)).toMatchObject({ kind: "class" });
		const attr = at('h.button.class("ui-badge").attr("data-variant", "|")');
		expect(kitContext(attr.text, attr.offset)).toMatchObject({
			kind: "variant",
			classes: ["ui-badge"],
		});
		const obj = at('el("a", { class: "ui-button", "data-size": "|" })');
		expect(kitContext(obj.text, obj.offset)).toMatchObject({
			kind: "size",
			classes: ["ui-button"],
		});
	});

	test("is null elsewhere", () => {
		const plain = at('const a = "ui-|"');
		expect(kitContext(plain.text, plain.offset)).toBeNull();
		const hole = at('html`<p class="${cls(|)}">`');
		expect(kitContext(hole.text, hole.offset)).toBeNull();
	});
});

describe("kitCompletions", () => {
	test("offers classes with docs, and the values of the classes in context", () => {
		const cls = at('html`<a class="|">`');
		const doc = TextDocument.create("file:///a.ts", "typescript", 1, cls.text);
		const items = kitCompletions(kit, doc, cls.text, cls.offset)!;
		expect(items.map((i) => i.label)).toEqual(["ui-button", "ui-badge", "ui-button-icon"]);
		expect((items[0]!.documentation as { value: string }).value).toContain(
			"**Parts:** `ui-button-icon`",
		);

		const value = at('h.a.class("ui-button").attr("data-variant", "|")');
		const doc2 = TextDocument.create("file:///a.ts", "typescript", 1, value.text);
		expect(kitCompletions(kit, doc2, value.text, value.offset)!.map((i) => i.label)).toEqual([
			"ghost",
			"outline",
		]);
	});

	test("offers every class's values when none in context has any", () => {
		const value = at('html`<a data-variant="|">`');
		const doc = TextDocument.create("file:///a.ts", "typescript", 1, value.text);
		expect(kitCompletions(kit, doc, value.text, value.offset)!.map((i) => i.label)).toEqual([
			"ghost",
			"outline",
			"soft",
		]);
	});
});

describe("kitHover", () => {
	test("describes a class anywhere and a value in context", () => {
		const text = 'html`<a class="ui-button" data-variant="ghost">`';
		const doc = TextDocument.create("file:///a.ts", "typescript", 1, text);
		const cls = kitHover(kit, doc, text, text.indexOf("button"));
		expect((cls!.contents as { value: string }).value).toContain("A button.");
		const value = kitHover(kit, doc, text, text.indexOf("ghost") + 1);
		expect((value!.contents as { value: string }).value).toContain("On `ui-button`");
		expect(kitHover(kit, doc, text, text.indexOf("html"))).toBeNull();
	});
});
