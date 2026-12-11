import { join } from "node:path";

import { describe, it } from "@effect/vitest";
import { createClient } from "@libsql/client";
import { Effect } from "effect";

import { libsqlDatabase } from "../../src/bun/db.ts";
import { dir } from "./helpers.ts";

describe("libSQL file database", () => {
	it.live("opens a new file while another server holds its lock", () =>
		Effect.gen(function* () {
			// Not in WAL mode yet, and locked: the state of a first start by two servers at once.
			const other = createClient({ url: `file:${join(dir, "together.db")}` });
			yield* Effect.promise(async () => {
				await other.execute("CREATE TABLE held (a)");
				const write = await other.transaction("write");
				await write.execute("INSERT INTO held VALUES (1)");
				setTimeout(() => void write.commit().then(() => other.close()), 300);
			});
			yield* libsqlDatabase({ url: `file:${join(dir, "together.db")}` });
		}).pipe(Effect.scoped),
	);
});
