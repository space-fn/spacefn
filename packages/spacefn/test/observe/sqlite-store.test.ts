// The SQLite Telemetry store, Observe's own Database, against the contract every store keeps.
import { describe } from "@effect/vitest";

import { sqliteStore } from "../../src/observe/store.ts";
import { withObserveDb } from "./observe-db.ts";
import { storeContract } from "./store-contract.ts";

describe("sqliteStore", () => {
	storeContract((body) => withObserveDb((db) => body(sqliteStore(db))), { expires: true });
});
