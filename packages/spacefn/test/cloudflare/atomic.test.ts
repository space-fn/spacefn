import { describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll } from "vitest";

import { d1 } from "../../src/cloudflare/db.ts";
import { run } from "../atomic-shop.ts";

describe("atomic on D1", () => {
	let mf: Miniflare;

	beforeAll(async () => {
		mf = new Miniflare({
			modules: true,
			script: "export default { fetch: () => new Response() }",
			d1Databases: ["DB"],
		});
		await mf.ready;
	}, 30_000);

	afterAll(() => mf?.dispose());

	it.live(
		"applies every statement in one batch, or none",
		() =>
			run(
				Effect.flatMap(
					Effect.promise(() => mf.getD1Database("DB")),
					(db) => d1(db as never),
				),
				"INTEGER PRIMARY KEY",
			),
		30_000,
	);
});
