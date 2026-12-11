// Observe's tables as each store makes them: the same columns, in the order rows are written,
// and rollups that add up every bucket in its place.
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { clickhouseSchema } from "../../src/observe/clickhouse.ts";
import { migrations } from "../../src/observe/db.ts";
import { BOUNDS, HOUR, recordRollups } from "../../src/observe/ingest.ts";
import { LOG_COLUMNS, METRIC_COLUMNS, SPAN_COLUMNS } from "../../src/observe/store.ts";
import { DIALECTS, observeDbOn } from "./observe-db.ts";

const tables = { spans: SPAN_COLUMNS, logs: LOG_COLUMNS, metrics: METRIC_COLUMNS };

/** The columns a `CREATE TABLE` names, in order. */
const columnsOf = (sql: string, table: string) => {
	const body = sql.match(
		new RegExp(`CREATE TABLE (?:IF NOT EXISTS )?${table} \\(([\\s\\S]*?)\\)\\s*(?:ENGINE|;|$)`),
	)?.[1];
	return (body ?? "")
		.split(",")
		.map((part) => part.trim().split(/\s+/)[0]!)
		.filter((name) => /^[a-z_]+$/.test(name) && name !== "PRIMARY");
};

describe("the stores' schemas", () => {
	for (const [table, columns] of Object.entries(tables))
		it(`makes ${table} with the columns rows are written in, on SQLite and ClickHouse`, () => {
			const sqlite = migrations
				.map((m) => m.sql)
				.find((sql) => sql.includes(`CREATE TABLE ${table} (`));
			const clickhouse = clickhouseSchema(30).find((sql) => sql.includes(` ${table} (`));
			expect(columnsOf(sqlite ?? "", table)).toEqual([...columns]);
			expect(columnsOf(clickhouse ?? "", table)).toEqual([...columns]);
		});
});

for (const dialect of DIALECTS) {
	const withDb = observeDbOn(dialect);
	describe(`rollups on ${dialect}`, () => {
		it.effect("adds every bucket to the one in its place", () =>
			withDb((db) =>
				Effect.gen(function* () {
					const n = BOUNDS.length + 1;
					const first = Array.from({ length: n }, (_, i) => i);
					const second = Array.from({ length: n }, (_, i) => 100 * (i + 1));
					const rollup = { hour: HOUR, app: "shops", name: "Page /", errors: 0, total: 1 };
					yield* recordRollups(db, [{ ...rollup, count: 1, buckets: first }]);
					yield* recordRollups(db, [{ ...rollup, count: 1, buckets: second }]);
					const [row] = yield* db.sql.unsafe<{ buckets: string }>("SELECT buckets FROM rollups");
					expect(JSON.parse(row!.buckets)).toEqual(first.map((v, i) => v + second[i]!));
				}),
			),
		);

		it.effect("keeps the buckets only one side has, when the bounds change length", () =>
			withDb((db) =>
				Effect.gen(function* () {
					const rollup = { hour: HOUR, app: "shops", name: "Page /", errors: 0, total: 1 };
					yield* recordRollups(db, [{ ...rollup, count: 1, buckets: [1, 2, 3] }]);
					yield* recordRollups(db, [{ ...rollup, count: 1, buckets: [10, 20, 30, 40, 50] }]);
					yield* recordRollups(db, [{ ...rollup, count: 1, buckets: [100] }]);
					const [row] = yield* db.sql.unsafe<{ buckets: string }>("SELECT buckets FROM rollups");
					expect(JSON.parse(row!.buckets)).toEqual([111, 22, 33, 40, 50]);
				}),
			),
		);
	});
}
