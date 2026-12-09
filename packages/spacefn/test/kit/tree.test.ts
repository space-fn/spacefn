import { Effect, Schema } from "effect";
import { Html as EffectHtml, HtmlServer } from "effect/ui/html";
import { describe, expect, it } from "vitest";

import { tree } from "../../src/kit/builders.ts";
import { tree as treeHtml } from "../../src/kit/html.ts";

const render = async (view: (h: EffectHtml.H<string>) => unknown) => {
	const C = EffectHtml.component({ name: "Case", model: Schema.Null, message: Schema.String }).make(
		{ init: () => null, update: {}, view: (h) => view(h) as never },
	);
	return (await Effect.runPromise(HtmlServer.renderToHtml(C, {}))).html.replace(
		/<!--[^>]*-->/g,
		"",
	);
};

const items = [
	{ id: "docs", label: "Docs", open: true, children: [{ id: "setup", label: "Setup" }] },
	{ label: "Notes", href: "/notes" },
];

describe("Ui.tree", () => {
	it("stays a plain list until its items move", async () => {
		const out = await render((h) => tree(h, { items }));
		expect(out).toMatch(/^<ul class="ui-tree"/);
		expect(out).not.toContain("data-id");
	});

	it("marks each item's id and listens for moves on a Page", async () => {
		const out = await render((h) =>
			tree(h, { items, label: "Pages", onMove: (m) => `${m.id}>${m.parent}@${m.index}` }),
		);
		expect(out).toMatch(/^<div class="ui-tree-mover" data-tree-move(="")? data-controlled(="")?>/);
		expect(out).toContain('<li class="ui-tree-item" data-id="docs">');
		expect(out).toContain(
			'<li class="ui-tree-item" data-id="setup"><span class="ui-tree-label" tabindex="0">',
		);
		// An item without an id goes by its href.
		expect(out).toContain('data-id="/notes"><a class="ui-tree-label" href="/notes">');
		expect(out).toContain('class="ui-tree-value"');
		expect(out).toContain('class="ui-sr-only ui-tree-status" role="status"');
	});

	it("moves without a Page as `move`, sent from the tree", () => {
		const out = String(treeHtml({ items, move: true }));
		expect(out).toMatch(/^<div class="ui-tree-mover" data-tree-move>/);
		expect(out).not.toContain("data-controlled");
		expect(out).toContain('<input class="ui-tree-value" type="hidden">');
	});
});
