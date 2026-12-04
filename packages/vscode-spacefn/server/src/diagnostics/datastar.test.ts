import { describe, expect, test } from "vitest";
import { TextDocument } from "vscode-languageserver-textdocument";
import { DiagnosticSeverity } from "vscode-languageserver/node";

import { datastarCodeActions, nearestPlugin, validateHtmlDatastar } from "./datastar";

const docOf = (markup: string) =>
	TextDocument.create("file:///view.ts", "typescript", 1, `const view = html\`${markup}\`;`);

const check = (markup: string, mode?: "datastar-only" | "strict" | "off") =>
	validateHtmlDatastar(docOf(markup), mode);

describe("validateHtmlDatastar", () => {
	test("ignores DataStar-looking text in ordinary attribute values", async () => {
		expect(await check('<div class="data-table" title="data-unknown"></div>')).toEqual([]);
	});

	test("handles an unfinished tag while editing", async () => {
		const doc = TextDocument.create(
			"file:///view.ts",
			"typescript",
			1,
			'const view = html`<div class="data-table"',
		);
		expect(await validateHtmlDatastar(doc)).toEqual([]);
	});

	describe("datastar-only (default)", () => {
		test("never flags plain data attributes", async () => {
			const markup =
				'<button data-variant="ghost" data-size="sm" data-back data-table="x" data-foo-bar="1">';
			expect(await check(markup)).toEqual([]);
		});

		test("accepts valid Datastar attributes", async () => {
			const markup =
				'<input data-bind:name data-on:click__debounce.300ms__prevent="@post(\'/x\')" data-show="$name" data-signals:user.name="1" data-on-intersect__once="x">';
			expect(await check(markup)).toEqual([]);
		});

		test("checks the plugin of an attribute with a key", async () => {
			const diagnostics = await check('<div data-tabel:x="1"></div>');
			expect(diagnostics).toHaveLength(1);
			expect(diagnostics[0]?.severity).toBe(DiagnosticSeverity.Warning);
			expect(diagnostics[0]?.message).toContain('Unknown DataStar plugin: "tabel"');
		});

		test("checks the plugin of an attribute with modifiers", async () => {
			const diagnostics = await check('<div data-foo__debounce.300ms="1"></div>');
			expect(diagnostics.map((d) => d.message)).toEqual(['Unknown DataStar plugin: "foo".']);
		});

		test("checks modifiers, including after a key", async () => {
			const diagnostics = await check('<div data-on:click__debunce.300ms="1"></div>');
			expect(diagnostics.map((d) => d.message)).toEqual(['Unknown DataStar modifier: "debunce".']);
		});

		test("hints at a plain name near a plugin", async () => {
			for (const [typo, plugin] of [
				["shwo", "show"],
				["bnid", "bind"],
				["singals", "signals"],
			]) {
				const diagnostics = await check(`<div data-${typo}="x"></div>`);
				expect(diagnostics).toHaveLength(1);
				expect(diagnostics[0]?.severity).toBe(DiagnosticSeverity.Hint);
				expect(diagnostics[0]?.message).toContain(`"data-${plugin}"`);
			}
		});

		test("keeps common real names silent", async () => {
			const names = [
				"id",
				"state",
				"side",
				"open",
				"size",
				"variant",
				"value",
				"key",
				"index",
				"testid",
			];
			const markup = `<div ${names.map((n) => `data-${n}="1"`).join(" ")}></div>`;
			expect(await check(markup)).toEqual([]);
			for (const name of names) expect(nearestPlugin(name)).toBeUndefined();
		});
	});

	describe("strict", () => {
		test("flags every unknown data attribute", async () => {
			const diagnostics = await check('<div data-table="value" data-variant="x"></div>', "strict");
			expect(diagnostics.map((d) => d.message)).toEqual([
				'Unknown DataStar plugin: "table".',
				'Unknown DataStar plugin: "variant".',
			]);
		});

		test("warns on a typo with its fix", async () => {
			const diagnostics = await check('<div data-shwo="x"></div>', "strict");
			expect(diagnostics[0]?.severity).toBe(DiagnosticSeverity.Warning);
			expect(diagnostics[0]?.message).toContain('Did you mean "data-show"?');
		});
	});

	test("off checks nothing", async () => {
		expect(await check('<div data-tabel:x="1" data-shwo="x"></div>', "off")).toEqual([]);
	});
});

describe("datastarCodeActions", () => {
	test("offers a quick fix that renames a typo", async () => {
		const doc = docOf('<div data-shwo="$open"></div>');
		const actions = datastarCodeActions(doc.uri, await validateHtmlDatastar(doc));

		expect(actions).toHaveLength(1);
		expect(actions[0]?.title).toBe("Change to `data-show`");
		const [edit] = actions[0]!.edit!.changes![doc.uri]!;
		expect(edit?.newText).toBe("data-show");
		expect(doc.getText(edit!.range)).toBe("data-shwo");
	});

	test("renames only the plugin of a keyed typo", async () => {
		const doc = docOf("<input data-bnid:name>");
		const [action] = datastarCodeActions(doc.uri, await validateHtmlDatastar(doc));
		const [edit] = action!.edit!.changes![doc.uri]!;
		expect(doc.getText(edit!.range)).toBe("data-bnid");
		expect(edit?.newText).toBe("data-bind");
	});

	test("ignores other diagnostics", async () => {
		const doc = docOf('<div data-foo:x="1"></div>');
		expect(datastarCodeActions(doc.uri, await validateHtmlDatastar(doc))).toEqual([]);
	});
});

describe("undeclared signals", () => {
	test("flags a $signal nothing declares", async () => {
		const doc = docOf('<input data-bind:name><p data-text="$name + $nmae"></p>');
		const diagnostics = await validateHtmlDatastar(doc);
		expect(diagnostics.map((d) => d.message)).toEqual([
			'Undeclared signal: "$nmae". Declare it with data-signals, data-bind or data-computed.',
		]);
		expect(doc.getText(diagnostics[0]!.range)).toBe("$nmae");
	});

	test("counts declarations in every template of the file", async () => {
		const doc = TextDocument.create(
			"file:///view.ts",
			"typescript",
			1,
			'const a = html`<div data-signals="{open: false}"></div>`;\nconst b = html`<p data-show="$open"></p>`;',
		);
		expect(await validateHtmlDatastar(doc)).toEqual([]);
	});

	test("stays quiet when a hole could declare it", async () => {
		expect(await check('<div ${attrs}><p data-show="$open"></p></div>')).toEqual([]);
		expect(await check('<div data-signals="${json}"><p data-show="$open"></p></div>')).toEqual([]);
		expect(await check('<div>${rows}<p data-show="$open"></p></div>')).toEqual([]);
	});

	test("still flags with a hole in a plain value", async () => {
		const diagnostics = await check('<a href="${url}" data-show="$open"></a>');
		expect(diagnostics).toHaveLength(1);
	});

	test("off checks nothing", async () => {
		expect(await check('<p data-show="$open"></p>', "off")).toEqual([]);
	});
});
