import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fixtureApp, space } from "./fixture.ts";

describe("space db:seed --stage", () => {
	let app: Awaited<ReturnType<typeof fixtureApp>>;
	const run = async (args: readonly string[]) => {
		const cli = space(app.root, args, {
			SPACE_DATA_DIR: join(app.data, "dev"),
			APP_URL: "http://app.test",
		});
		const code = await cli.exited;
		return { code, log: cli.log() };
	};

	beforeAll(async () => {
		app = await fixtureApp("mini-shopify");
		for (const args of [["key:generate"], ["migrate", "--stage", "staging"]]) {
			const done = await run(args);
			expect(done.code, done.log).toBe(0);
		}
	}, 120_000);
	afterAll(() => app?.cleanup());

	it("names the stage's databases and stops, with no terminal to ask in and no --yes", async () => {
		const { code, log } = await run(["db:seed", "--stage", "staging"]);
		expect(code, log).toBe(1);
		expect(log).toMatch(/space db:seed: seeds platform \(.+\); pass --yes to go on/);
		expect(log).not.toMatch(/seeded/);
	}, 60_000);

	it("seeds them with --yes", async () => {
		const { code, log } = await run(["db:seed", "--stage", "staging", "--yes"]);
		expect(code, log).toBe(0);
		expect(log).toMatch(/space db:seed: seeding platform \(.+\)/);
	}, 60_000);
});
