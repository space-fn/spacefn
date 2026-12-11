import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";

import { consoleFiles } from "../../src/infra/console.ts";
import { fixtureApp, space } from "./fixture.ts";

let app: Awaited<ReturnType<typeof fixtureApp>>;
// Kv outlives a command only on Redis: SPACE_TEST_REDIS_URL=redis://localhost:6379.
const redisUrl = process.env.SPACE_TEST_REDIS_URL;
const run = async (args: readonly string[]) => {
	const cli = space(app.root, args, redisUrl ? { REDIS_URL: redisUrl } : {});
	const code = await cli.exited;
	return { code, log: cli.log() };
};

beforeAll(async () => {
	app = await fixtureApp("services-bun");
	const files = {
		"console/kv/put.ts": [
			'import { Effect, Schema } from "effect";',
			'import { Console, Kv } from "spacefn";',
			'const Note = Kv.make("note", { key: Schema.String, value: Schema.String });',
			"export default Console.command({",
			'\tdescription: "Puts a value in KV",',
			"\targs: Schema.Struct({ key: Schema.String, times: Schema.optional(Schema.Number), loud: Schema.Boolean }),",
			"\trun: ({ key, times = 1, loud }) =>",
			"\t\tEffect.gen(function* () {",
			"\t\t\tyield* Note.set(key, (loud ? 'HI' : 'hi').repeat(times));",
			"\t\t\tyield* Effect.log(`got ${(yield* Note.get(key)).pipe((o) => o._tag === 'Some' ? o.value : 'none')}`);",
			"\t\t}),",
			"});",
		],
		"console/kv/show.ts": [
			'import { Effect, Option, Schema } from "effect";',
			'import { Console, Kv } from "spacefn";',
			'const Note = Kv.make("note", { key: Schema.String, value: Schema.String });',
			"export default Console.command({",
			"\targs: Schema.Struct({ key: Schema.String }),",
			"\trun: ({ key }) => Effect.flatMap(Note.get(key), (o) => Effect.log(`kv ${key}=${Option.getOrElse(o, () => 'none')}`)),",
			"});",
		],
		"console/env/show.ts": [
			'import { Effect } from "effect";',
			'import { Console } from "spacefn";',
			"export default Console.command({ run: () => Effect.log(`where=${process.env.WHERE}`) });",
		],
		".env": ["WHERE=local"],
		".env.prod": ["WHERE=prod"],
		"console/broken.ts": ["export default 1;"],
		"console/migrate.ts": ["export default 1;"],
		"console/_skip/helper.ts": ["export default 1;"],
		"app/lang/en/cart.json": ['{ "title": "Cart" }'],
	};
	for (const [file, lines] of Object.entries(files)) {
		await mkdir(join(app.root, file, ".."), { recursive: true });
		await writeFile(join(app.root, file), lines.join("\n"));
	}
}, 60_000);
afterAll(() => app.cleanup());

describe("console/ commands", () => {
	it("finds them by folder", async () => {
		expect((await consoleFiles(app.root)).map(({ name, file }) => [name, file])).toEqual([
			["broken", "console/broken.ts"],
			["env:show", "console/env/show.ts"],
			["kv:put", "console/kv/put.ts"],
			["kv:show", "console/kv/show.ts"],
			["migrate", "console/migrate.ts"],
		]);
	});

	it("runs one with its flags and the App's services", async () => {
		const { code, log } = await run(["kv:put", "--key", "greeting", "--times", "2", "--loud"]);
		expect(log).toContain("got HIHI");
		expect(code).toBe(0);
	}, 60_000);

	it("reads .env, or with --stage that stage's file and not .env", async () => {
		expect((await run(["env:show"])).log).toContain("where=local");
		expect((await run(["env:show", "--stage", "prod"])).log).toContain("where=prod");
		const bad = await run(["env:show", "--stage", "../x"]);
		expect(bad.log).toContain("--stage takes a stage's name");
		expect(bad.code).toBe(1);
	}, 60_000);

	it.skipIf(!redisUrl)(
		"sets a Feature on the App's Kv with feature:activate and feature:deactivate",
		async () => {
			const on = await run(["feature:activate", "new-checkout", "--for", "7"]);
			expect(on.log).toContain("new-checkout is on for 7");
			expect(on.code).toBe(0);
			expect((await run(["kv:show", "--key", "feature:new-checkout:7"])).log).toContain(
				"kv feature:new-checkout:7=1",
			);
			const off = await run(["feature:deactivate", "new-checkout"]);
			expect(off.log).toContain("new-checkout is off for everyone");
			expect((await run(["kv:show", "--key", "feature:new-checkout:*"])).log).toContain(
				"kv feature:new-checkout:*=0",
			);
		},
		120_000,
	);

	it("lists the scheduled tasks, and runs one by name or number", async () => {
		const list = await run(["schedule:run"]);
		expect(list.log).toContain("1. schedule 0 3 * * *  (0 3 * * *)");
		expect((await run(["schedule:run", "1"])).log).toContain("nightly run");
		expect((await run(["schedule:run", "schedule 0 3 * * *"])).code).toBe(0);
		const missing = await run(["schedule:run", "2"]);
		expect(missing.log).toContain('[SCHEDULE_RUN] No scheduled task is "2"');
		expect(missing.code).toBe(1);
	}, 180_000);

	it("lists and retries the failed Jobs", async () => {
		// A queue of its own: a shared Redis may hold other tests' failed Jobs.
		const none = await run(["jobs:failed", "--queue", "console-none"]);
		expect(none.log).toContain("space jobs:failed: no failed Jobs on console-none");
		expect(none.code).toBe(0);
		const which = await run(["jobs:retry"]);
		expect(which.log).toContain("[JOBS_FAILED] space jobs:retry needs to know which");
		expect(which.code).toBe(1);
		const missing = await run(["jobs:retry", "--id", "nope"]);
		expect(missing.log).toContain("[JOBS_FAILED] No failed Job has the id nope");
		expect(missing.code).toBe(1);
		expect((await run(["jobs:retry", "--queue", "console-none"])).log).toContain(
			"sent 0 Job(s) back",
		);
	}, 180_000);

	it.skipIf(!redisUrl)(
		"adds a Locale with locale:add, then overrides its Translations with locale:set",
		async () => {
			const add = await run(["locale:add", "fr"]);
			expect(add.log).toContain("copied cart.json from en to app/lang/fr/");
			expect(await readFile(join(app.root, "app/lang/fr/cart.json"), "utf8")).toContain("Cart");
			const set = await run(["locale:set", "fr", "cart.title", "Panier"]);
			expect(set.log).toContain('cart.title in fr is now "Panier"');
			expect(set.code).toBe(0);
			expect((await run(["kv:show", "--key", "lang:fr"])).log).toContain(
				'kv lang:fr={"cart.title":"Panier"}',
			);
			const unknown = await run(["locale:set", "fr", "cart.nope", "x"]);
			expect(unknown.log).toContain("[LANG_OVERRIDE] cart.nope is not a key of the en Lang files");
			expect(unknown.code).toBe(1);
			expect((await run(["locale:set", "fr", "cart.title", "--unset"])).code).toBe(0);
			expect((await run(["kv:show", "--key", "lang:fr"])).log).toContain("kv lang:fr=none");
		},
		180_000,
	);

	it("rejects a flag of the wrong type", async () => {
		const { code, log } = await run(["kv:put", "--key", "k", "--times", "x"]);
		expect(log).toContain('Invalid value for flag --times: "x"');
		expect(code).toBe(1);
	}, 60_000);

	it("reports a file that doesn't export a Console.command", async () => {
		const { code, log } = await run(["broken"]);
		expect(log).toContain("[CONSOLE_DEFAULT] console/broken.ts");
		expect(code).toBe(1);
	}, 60_000);

	it("lists them after the built-in verbs", async () => {
		const { log } = await run(["list"]);
		expect(log).toContain(
			[
				"The app's, in console/",
				"  broken    console/broken.ts",
				"  env:show  console/env/show.ts",
				"  kv:put    console/kv/put.ts",
				"  kv:show   console/kv/show.ts",
				"  ! console/migrate.ts never runs: space migrate is a built-in verb. Rename it.",
			].join("\n"),
		);
	}, 60_000);
});
