import { describe, expect, test } from "vitest";

import {
	declaredSignals,
	holeCouldDeclare,
	objectKeys,
	parseDatastarName,
	signalUses,
} from "./datastar";

describe("declaredSignals", () => {
	test("reads the keys of a data-signals object", () => {
		expect(declaredSignals(`<div data-signals="{count: 0, name: 'x'}"></div>`)).toEqual([
			"count",
			"name",
		]);
	});

	test("keeps only top-level keys, quoted or nested", () => {
		const html = `<div data-signals="{user: {name: 'a', age: 1}, 'is-open': false, list: [1, {x: 2}]}">`;
		expect(declaredSignals(html)).toEqual(["user", "isOpen", "list"]);
	});

	test("reads data-signals keys, camel-casing kebab names and keeping the root", () => {
		expect(declaredSignals('<input data-signals:my-count="1" data-signals:user.name="a">')).toEqual(
			["myCount", "user"],
		);
	});

	test("reads data-bind in both forms, plus ref, indicator and computed", () => {
		const html =
			'<input data-bind:email><input data-bind="password"><p data-ref:para data-indicator="loading" data-computed:total="$a + 1">';
		expect(declaredSignals(html)).toEqual(["email", "password", "para", "loading", "total"]);
	});

	test("ignores holes and plain data attributes", () => {
		expect(declaredSignals('<div data-variant="x" data-signals="${json}"></div>')).toEqual([]);
		expect(declaredSignals("<div></div>")).toEqual([]);
	});
});

describe("objectKeys", () => {
	test("returns nothing for a non-object", () => {
		expect(objectKeys("$a")).toEqual([]);
	});
});

describe("signalUses", () => {
	test("finds $signal roots in Datastar values, not in strings, holes or text", () => {
		const html = `<p data-text="$user.name + ' $notMe'" data-show="\${'$hole'} && $open">$text</p>`;
		expect(signalUses(html).map((u) => u.name)).toEqual(["user", "open"]);
	});

	test("gives each use its place in the body", () => {
		const html = '<p data-text="$count">';
		const [use] = signalUses(html);
		expect(html.slice(use!.start, use!.end)).toBe("$count");
	});
});

describe("holeCouldDeclare", () => {
	test("is false without holes, or with holes only in plain values", () => {
		expect(holeCouldDeclare('<p data-text="$a">')).toBe(false);
		expect(holeCouldDeclare('<a href="${url}" data-text="$a">')).toBe(false);
	});

	test("is true for holes between tags, among attributes or in a declaring value", () => {
		expect(holeCouldDeclare("<div>${rows}</div>")).toBe(true);
		expect(holeCouldDeclare("<div ${attrs}></div>")).toBe(true);
		expect(holeCouldDeclare('<div data-signals="${json}"></div>')).toBe(true);
	});
});

describe("parseDatastarName", () => {
	test("splits plugin, key and modifiers with their places", () => {
		const name = "data-on:click__debounce.300ms__prevent";
		const parsed = parseDatastarName(name);
		expect(parsed.plugin).toBe("on");
		expect(parsed.key).toBe("click");
		expect(parsed.modifiers.map((m) => [m.name, m.args, name.slice(m.start, m.end)])).toEqual([
			["debounce", ["300ms"], "debounce.300ms"],
			["prevent", [], "prevent"],
		]);
	});
});
