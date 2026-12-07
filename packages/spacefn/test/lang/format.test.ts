import { describe, expect, it } from "vitest";

import { argumentsOf, format, MessageSyntaxError, parse } from "../../src/lang/format.ts";

describe("format", () => {
	it("puts in arguments and leaves a missing one as written", () => {
		expect(format("Hello, {name}!", { name: "Ada" })).toBe("Hello, Ada!");
		expect(format("Hello, {name}!")).toBe("Hello, {name}!");
	});

	it("shows the argument, not NaN, for a plural or number without a number", () => {
		const text = "{n, plural, one {# item} other {# items}}";
		expect(format(text)).toBe("{n} items");
		expect(format(text, { n: "many" })).toBe("{n} items");
		expect(format(text, { n: "3" })).toBe("3 items");
		expect(format("{total, number} in all", { total: null })).toBe("{total} in all");
	});

	it("chooses a plural case by the locale's rules, exact cases first", () => {
		const text = "{n, plural, =0 {No items} one {# item} other {# items}}";
		expect(format(text, { n: 0 })).toBe("No items");
		expect(format(text, { n: 1 })).toBe("1 item");
		expect(format(text, { n: 1200 })).toBe("1,200 items");
		expect(format(text, { n: 1200 }, "de")).toBe("1.200 items");
		expect(
			format(
				"{n, plural, one {# zloty} few {# zlote} many {# zlotych} other {# zl}}",
				{ n: 3 },
				"pl",
			),
		).toBe("3 zlote");
	});

	it("chooses a select case, else other, and nests", () => {
		const text = "{role, select, admin {{name} runs it} other {{name} uses it}}";
		expect(format(text, { role: "admin", name: "Ada" })).toBe("Ada runs it");
		expect(format(text, { role: "guest", name: "Bo" })).toBe("Bo uses it");
	});

	it("reads only a value or case of its own, not what every object inherits", () => {
		const text = "{role, select, admin {Admin} other {Member}}";
		for (const role of ["constructor", "toString", "__proto__", "hasOwnProperty"])
			expect(format(text, { role })).toBe("Member");
		expect(format("Hi {constructor} and {toString}")).toBe("Hi {constructor} and {toString}");
		expect(format("{n, plural, other {#}}{valueOf, number}", { n: 1 })).toBe("1{valueOf}");
		expect(() => parse("{role, select, constructor {x}}")).toThrow(MessageSyntaxError);
	});

	it("writes numbers for the locale", () => {
		expect(format("{total, number} left", { total: 1234.5 }, "fr")).toBe("1 234,5 left");
	});

	it("quotes braces and # with apostrophes", () => {
		expect(format("Use '{name}' as is, it''s fine")).toBe("Use {name} as is, it's fine");
		expect(format("{n, plural, other {'#'# done}}", { n: 2 })).toBe("#2 done");
	});

	it("rejects a malformed Translation", () => {
		expect(() => parse("{n, plural, one {x}}")).toThrow(MessageSyntaxError);
		expect(() => parse("{n, date}")).toThrow(MessageSyntaxError);
		expect(() => parse("oops }")).toThrow(MessageSyntaxError);
		expect(() => parse("{open")).toThrow(MessageSyntaxError);
	});

	it("lists the arguments a Translation takes, with their types", () => {
		const args = argumentsOf(
			parse("{name} has {n, plural, other {# {kind, select, a {A} other {B}}}}"),
		);
		expect(Object.fromEntries(args)).toEqual({ name: "any", n: "number", kind: "string" });
	});
});
