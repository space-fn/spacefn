import { expect, test } from "vitest";

import { namedParams } from "../../src/sql/params.ts";

test("rewrites named parameters and remembers their order", () => {
	expect(namedParams("SELECT * FROM t WHERE a = :id AND b = :name AND c = :id")).toEqual({
		sql: "SELECT * FROM t WHERE a = ? AND b = ? AND c = ?",
		names: ["id", "name", "id"],
	});
});

test("leaves placeholders inside strings and comments alone", () => {
	const result = namedParams("SELECT ':not', \"x:y\" -- :comment\nFROM t WHERE a = :id");
	expect(result.names).toEqual(["id"]);
	expect(result.sql).toContain("':not'");
	expect(result.sql).toContain("-- :comment");
});

test("refuses positional parameters", () => {
	expect(() => namedParams("SELECT * FROM t WHERE id = ?")).toThrow("Use named parameters");
});

test("a minus operator before a parameter is not a comment", () => {
	expect(namedParams("SELECT 1 - 1 AS d, :a FROM t").names).toEqual(["a"]);
	expect(namedParams("SELECT :a FROM t WHERE x = y -").names).toEqual(["a"]);
});

test("a :: cast is not a parameter", () => {
	expect(namedParams("SELECT x::text FROM t WHERE id = :id").names).toEqual(["id"]);
});

test("leaves block comments alone", () => {
	const result = namedParams("SELECT /* why? :not */ a FROM t WHERE a = :id");
	expect(result.names).toEqual(["id"]);
	expect(result.sql).toBe("SELECT /* why? :not */ a FROM t WHERE a = ?");
});

test("leaves Postgres dollar quotes and escape strings alone", () => {
	const dollar = namedParams("SELECT $$is it ? or :not$$, $q$:not ?$q$ FROM t WHERE a = :id");
	expect(dollar).toEqual({
		sql: "SELECT $$is it ? or :not$$, $q$:not ?$q$ FROM t WHERE a = ?",
		names: ["id"],
	});
	const escaped = namedParams(String.raw`SELECT E'it\'s :not', 'a\' FROM t WHERE a = :id`);
	expect(escaped.names).toEqual(["id"]);
	// LIKE'...' ends in an e, and is no escape string.
	expect(namedParams(String.raw`SELECT 1 FROM t WHERE a LIKE'a\' AND b = :b`).names).toEqual(["b"]);
});
