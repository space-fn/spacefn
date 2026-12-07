import { Effect, Schema } from "effect";
import { Html as EffectHtml } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { describe, expect, it } from "vitest";

import * as Ui from "../../src/kit/builders.ts";
import { formatBytes } from "../../src/kit/components/attachment/attachment.ts";
import { accepts } from "../../src/kit/components/dropzone/accepts.ts";
import {
	attachment,
	checkboxGroup,
	dropzone,
	dateField,
	numberField,
	password,
	search,
	select,
	tagsInput,
	textarea,
} from "../../src/kit/html.ts";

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

const scene = <C extends typeof Fields | typeof Tags | typeof Labels | typeof Uploads>(
	component: C,
	f: (s: HtmlScene.Steps<C>) => unknown,
) =>
	Effect.gen(function* () {
		f(yield* HtmlScene.make(component, {} as never));
	}).pipe(Effect.scoped, Effect.runSync);

const TAG_OPTIONS = [
	{ value: "a", label: "Alpha" },
	{ value: "b", label: "Beta" },
	{ value: "c", label: "Gamma", disabled: true },
];

/** A Page keeping a checkbox group's picked values, shown joined. */
const Tags = EffectHtml.component({
	name: "Tags",
	model: Schema.Array(Schema.String),
	message: Schema.Array(Schema.String),
}).make({
	init: () => ["a"],
	update: (_, message) => message,
	view: (h, model) =>
		h.div.children(
			h.output.children(model.join(",") || "none"),
			Ui.checkboxGroup(h, {
				name: "tags",
				label: "Tags",
				all: "Every tag",
				options: TAG_OPTIONS,
				value: model,
				onChange: (value) => value,
			}),
		),
});

const TagsState = Schema.Struct({ value: Schema.Array(Schema.String), draft: Schema.String });

/** A Page keeping a tags input's state, its tags shown joined. */
const Labels = EffectHtml.component({
	name: "Labels",
	model: TagsState,
	message: TagsState,
}).make({
	init: () => ({ value: ["red"], draft: "" }),
	update: (_, message) => message,
	view: (h, model) =>
		h.div.children(
			h.output.children(model.value.join(",") || "none"),
			Ui.tagsInput(h, {
				name: "labels",
				label: "Labels",
				state: model,
				onChange: (state) => state,
			}),
		),
});

/** A Page showing the names of the files it was last given. */
const Uploads = EffectHtml.component({
	name: "Uploads",
	model: Schema.String,
	message: Schema.String,
}).make({
	init: () => "none",
	update: (_, message) => message,
	view: (h, model) =>
		h.div.children(
			h.output.children(model),
			Ui.dropzone(h, {
				id: "docs",
				accept: ".pdf",
				multiple: true,
				onFiles: (files) => files.map((file) => file.name).join(","),
			}),
			h.label.attr("for", "docs").children("Documents"),
		),
});

const pdf = (name: string) => new File(["x"], name, { type: "application/pdf" });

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
		scene(Fields, (s) =>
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

	it("draw a checkbox group whose all box shows a dash while some are picked", () => {
		const some = checkboxGroup({
			name: "t",
			all: "All",
			options: TAG_OPTIONS,
			value: ["a"],
		}).toString();
		expect(some).toMatch(
			/<input class="ui-checkbox ui-checkbox-group-all" type="checkbox" data-mixed>/,
		);
		expect(some).toMatch(/name="t" value="a" checked>/);
		const every = checkboxGroup({ name: "t", all: "All", options: TAG_OPTIONS, value: ["a", "b"] });
		expect(every.toString()).toMatch(/ui-checkbox-group-all" type="checkbox" checked>/);
		expect(checkboxGroup({ name: "t", options: TAG_OPTIONS }).toString()).not.toContain(
			"ui-checkbox-group-all",
		);
	});

	it("send a Page the picked values, all or none from the all box", () =>
		scene(Tags, (s) =>
			s
				.click(HtmlLocator.label("Beta"))
				.expect(HtmlLocator.role("status"))
				.toHaveText("a,b")
				.click(HtmlLocator.label("Alpha"))
				.expect(HtmlLocator.role("status"))
				.toHaveText("b")
				.click(HtmlLocator.label("Every tag"))
				.expect(HtmlLocator.role("status"))
				.toHaveText("a,b")
				.click(HtmlLocator.label("Every tag"))
				.expect(HtmlLocator.role("status"))
				.toHaveText("none"),
		));

	it("draw a date field, with a time when asked", () => {
		const day = dateField({ name: "on", value: "2026-12-24" }).toString();
		expect([...day.matchAll(/data-segment="(\w+)"/g)].map((m) => m[1])).toEqual([
			"month",
			"day",
			"year",
		]);
		expect(day).toContain('type="hidden" name="on" value="2026-12-24"');
		const gb = dateField({ locale: "en-GB", time: true }).toString();
		expect([...gb.matchAll(/data-segment="(\w+)"/g)].map((m) => m[1])).toEqual([
			"day",
			"month",
			"year",
			"hour",
			"minute",
		]);
		expect(gb).toMatch(/data-segment="day"[^>]*data-empty[^>]*>dd</);
	});

	it("draw tags with a hidden field each and the suggestions in a list", () => {
		const markup = tagsInput({
			name: "labels",
			id: "labels",
			value: ["red", "blue"],
			suggestions: ["green"],
			only: true,
		}).toString();
		expect(markup).toContain('<input type="hidden" name="labels" value="red">');
		expect(markup).toContain('aria-label="Remove blue"');
		expect(markup).toContain('list="labels-suggestions"');
		expect(markup).toContain('<datalist id="labels-suggestions"><option value="green">');
		expect(markup).toContain("data-only");
	});

	it("add a Page's tags on Enter or a comma, and take them out", () =>
		scene(Labels, (s) =>
			s
				.type(HtmlLocator.label("Labels"), "blue")
				.keydown(HtmlLocator.label("Labels"), "Enter")
				.expect(HtmlLocator.role("status"))
				.toHaveText("red,blue")
				.type(HtmlLocator.label("Labels"), " red , green,gr")
				.expect(HtmlLocator.role("status"))
				.toHaveText("red,blue,green")
				.click(HtmlLocator.label("Remove red"))
				.expect(HtmlLocator.role("status"))
				.toHaveText("blue,green")
				.type(HtmlLocator.label("Labels"), "")
				.keydown(HtmlLocator.label("Labels"), "Backspace")
				.expect(HtmlLocator.role("status"))
				.toHaveText("blue"),
		));

	it("take the files an accept list names", () => {
		const png = { name: "a.PNG", type: "image/png" };
		expect(accepts(png, "")).toBe(true);
		expect(accepts(png, ".png")).toBe(true);
		expect(accepts(png, "image/*")).toBe(true);
		expect(accepts(png, "application/pdf, .jpg")).toBe(false);
	});

	it("draw a dropzone around a file input, and attachments with their size or progress", () => {
		const zone = dropzone({ name: "docs", accept: "image/*", multiple: true }).toString();
		expect(zone).toMatch(/^<label class="ui-dropzone">/);
		expect(zone).toContain('type="file" name="docs" accept="image/*" multiple');
		expect(formatBytes(512)).toBe("512 B");
		expect(formatBytes(2_400_000)).toBe("2.4 MB");
		expect(attachment({ name: "a.pdf", size: 2400 }).toString()).toContain("2.4 KB");
		const sending = attachment({ name: "a.pdf", state: "uploading", progress: 40 }).toString();
		expect(sending).toContain("Uploading… 40%");
		expect(sending).toContain('<progress class="ui-progress ui-attachment-progress" value="40"');
		expect(attachment({ name: "a.pdf", state: "error", error: "Too big" }).toString()).toContain(
			"Too big",
		);
	});

	it("send a Page the files picked or dropped that the zone takes", () =>
		scene(Uploads, (s) =>
			s
				.change(HtmlLocator.label("Documents"), { files: [pdf("a.pdf"), pdf("b.pdf")] })
				.expect(HtmlLocator.role("status"))
				.toHaveText("a.pdf,b.pdf")
				.drop(HtmlLocator.label("Documents"), {
					files: [new File(["x"], "c.png", { type: "image/png" }), pdf("d.pdf")],
				})
				.expect(HtmlLocator.role("status"))
				.toHaveText("d.pdf"),
		));
});
