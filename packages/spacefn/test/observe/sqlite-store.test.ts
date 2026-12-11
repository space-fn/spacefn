// The database Telemetry store, Observe's own Database, against the contract every store keeps.
import { describe } from "@effect/vitest";

import { sqliteStore } from "../../src/observe/store.ts";
import { DIALECTS, withObserveDb } from "./observe-db.ts";
import { storeContract } from "./store-contract.ts";

for (const dialect of DIALECTS)
	describe(`sqliteStore on ${dialect}`, () => {
		storeContract((body) => withObserveDb((db) => body(sqliteStore(db)), dialect), {
			expires: true,
		});
	});
