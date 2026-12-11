// Exception groups count each failing trace once, however its spans are split into batches.
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { ingest, occurrences, recordExceptions } from "../../src/observe/ingest.ts";
import { sqliteStore } from "../../src/observe/store.ts";
import { DIALECTS, observeDbOn } from "./observe-db.ts";
import { spanRow } from "./store-contract.ts";

const failed = (traceId: string, spanId: string) =>
	spanRow("shops", {
		traceId,
		spanId,
		error: true,
		errorType: "NotFound",
		errorMessage: "no shop 42",
		stack: "NotFound: no shop 42\n    at find (/app/shops.ts:1:1)",
	});

const counts = (db: Parameters<typeof recordExceptions>[0]) =>
	db.sql.unsafe<{ count: number }>("SELECT count FROM exception_groups");

for (const dialect of DIALECTS) {
	const withDb = observeDbOn(dialect);
	describe(`recordExceptions on ${dialect}`, () => {
		it.effect("counts one trace's failure once when its spans come in two batches", () =>
			withDb((db) =>
				Effect.gen(function* () {
					yield* recordExceptions(db, occurrences([failed("t1", "a")]));
					yield* recordExceptions(db, occurrences([failed("t1", "b")]));
					expect(yield* counts(db)).toEqual([{ count: 1 }]);
				}),
			),
		);

		it.effect("counts one trace's failure once when other traces come between its batches", () =>
			withDb((db) =>
				Effect.gen(function* () {
					yield* recordExceptions(db, occurrences([failed("t1", "a")]));
					yield* recordExceptions(db, occurrences([failed("t2", "a")]));
					yield* recordExceptions(db, occurrences([failed("t1", "b")]));
					expect(yield* counts(db)).toEqual([{ count: 2 }]);
				}),
			),
		);

		it.effect("counts each failing trace, in one batch or many", () =>
			withDb((db) =>
				Effect.gen(function* () {
					yield* recordExceptions(db, occurrences([failed("t1", "a"), failed("t2", "a")]));
					yield* recordExceptions(db, occurrences([failed("t3", "a")]));
					yield* recordExceptions(db, occurrences([failed("t4", "c")]));
					expect(yield* counts(db)).toEqual([{ count: 4 }]);
				}),
			),
		);
	});

	describe(`ingest on ${dialect}`, () => {
		it.effect("counts a batch sent again once: exceptions, hourly counts and raw rows", () =>
			withDb((db) =>
				Effect.gen(function* () {
					const store = sqliteStore(db);
					// Interleaved traces: the last trace alone would count t1 again when the batch comes back.
					const batch = { spans: [failed("t1", "a"), failed("t2", "a"), failed("t1", "b")] };
					const settings = { sample: 1, slowMs: 1000 };
					yield* ingest(db, store, settings, batch);
					yield* ingest(db, store, settings, batch);
					expect(yield* counts(db)).toEqual([{ count: 2 }]);
					expect(yield* db.sql.unsafe("SELECT count, errors FROM rollups")).toEqual([
						{ count: 3, errors: 3 },
					]);
					expect(yield* store.spans({ since: 0 })).toHaveLength(3);
				}),
			),
		);
	});
}
