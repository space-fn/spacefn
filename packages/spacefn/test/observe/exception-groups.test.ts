// Exception groups count each failing trace once, however its spans are split into batches.
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { occurrences, recordExceptions } from "../../src/observe/ingest.ts";
import { withObserveDb } from "./observe-db.ts";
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

describe("recordExceptions", () => {
	it.effect("counts one trace's failure once when its spans come in two batches", () =>
		withObserveDb((db) =>
			Effect.gen(function* () {
				yield* recordExceptions(db, occurrences([failed("t1", "a")]));
				yield* recordExceptions(db, occurrences([failed("t1", "b")]));
				expect(yield* counts(db)).toEqual([{ count: 1 }]);
			}),
		),
	);

	it.effect("counts each failing trace, in one batch or many", () =>
		withObserveDb((db) =>
			Effect.gen(function* () {
				yield* recordExceptions(db, occurrences([failed("t1", "a"), failed("t2", "a")]));
				yield* recordExceptions(db, occurrences([failed("t3", "a")]));
				yield* recordExceptions(db, occurrences([failed("t1", "c")]));
				expect(yield* counts(db)).toEqual([{ count: 4 }]);
			}),
		),
	);
});
