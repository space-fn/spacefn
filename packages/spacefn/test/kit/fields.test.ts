import { Effect, Schema } from "effect";
import { Html as EffectHtml } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { describe, expect, it } from "vitest";

import * as Ui from "../../src/kit/builders.ts";
import { numberField, password, search, select, textarea } from "../../src/kit/html.ts";

/** A Page holding each field's text, showing the last one typed. */
const Fields = EffectHtml.component({
	name: "Fields",
	model: Schema.String,
	message: Schema.String,
}).make({
	init: () => "",
	update: (_, message) => message,
	view: (h, model) =>
		h.div.children(
			h.output.children(model),
			Ui.password(h, { label: "Password", onInput: (v) => `password:${v}` }),
			Ui.search(h, { label: "Find", value: model, onInput: (v) => `search:${v}` }),
			Ui.numberField(h, { label: "Seats", min: 1, onInput: (v) => `seats:${v}` }),
		),
});

const scene = (f: (s: HtmlScene.Steps<typeof Fields>) => unknown) =>
	Effect.gen(function* () {
		f(yield* HtmlScene.make(Fields, {}));
	}).pipe(Effect.scoped, Effect.runSync);

describe("the fields", () => {
	it("let a select's search field be forced on or off", () => {
		const options = [{ value: "a", label: "A" }];
		expect(select({ options }).toString()).not.toContain("data-searchable");
		expect(select({ options, searchable: true }).toString()).toContain('data-searchable="true"');
		expect(select({ options, searchable: false }).toString()).toContain('data-searchable="false"');
	});

	it("give an autoGrow textarea its least and most rows", () => {
		const markup = textarea({ rows: 2, autoGrow: true, maxRows: 6 }).toString();
		expect(markup).toContain("data-auto-grow");
		expect(markup).toContain('style="--ui-rows: 2; --ui-max-rows: 6"');
		expect(textarea({ rows: 3 }).toString()).not.toMatch(/data-auto-grow|style=/);
	});

	it("put a framed field's extra attributes on its input", () => {
		const markup = search({ name: "q", "data-bind": "q" }).toString();
		expect(markup).toMatch(/<input[^>]*data-bind="q"/);
		expect(markup).toMatch(/^<div class="ui-input-group ui-search" role="group">/);
		expect(password({ "data-bind": "pw" }).toString()).toMatch(/<input[^>]*data-bind="pw"/);
	});

	it("draw a password that hides, a search that clears and a number that steps", () => {
		const pw = password({ autocomplete: "new-password" }).toString();
		expect(pw).toContain('type="password"');
		expect(pw).toContain('autocomplete="new-password"');
		expect(pw).toContain('aria-pressed="false"');
		expect(search({}).toString()).toContain('placeholder="Search…"');
		const n = numberField({ min: 0, max: 10, step: 0.5 }).toString();
		expect(n).toContain('inputmode="decimal"');
		expect(n).toContain('aria-label="Decrease"');
		expect(n).toContain('aria-label="Increase"');
		expect(numberField({}).toString()).toContain('inputmode="numeric"');
	});

	it("send a Page what's typed in each", () =>
		scene((s) =>
			s
				.type(HtmlLocator.label("Password"), "hunter2")
				.expect(HtmlLocator.role("status"))
				.toHaveText("password:hunter2")
				.type(HtmlLocator.label("Find"), "tea")
				.expect(HtmlLocator.role("status"))
				.toHaveText("search:tea")
				.type(HtmlLocator.label("Seats"), "4")
				.expect(HtmlLocator.role("status"))
				.toHaveText("seats:4"),
		));
});
