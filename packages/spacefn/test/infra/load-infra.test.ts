import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { loadInfra } from "../../src/infra/load-infra.ts";
import { fixtureApp } from "./fixture.ts";

it("refuses a Resource declared in infra/app.ts, which the App's code would import", async () => {
	const app = await fixtureApp("services-bun");
	try {
		const file = join(app.root, "infra/app.ts");
		const stack = (await readFile(file, "utf8"))
			.replace('import { App } from "spacefn";', 'import { App, Env } from "spacefn";')
			.replace("uses: [Jobs]", "uses: [Jobs, Greeting]")
			.replace(
				"export const Services",
				'export const Greeting = Env.string("GREETING");\nexport const Services',
			);
		expect(stack).toContain("uses: [Jobs, Greeting]");
		await writeFile(file, stack);
		const error = await Effect.runPromise(Effect.flip(loadInfra(app.root)));
		expect(error.code).toBe("INFRA_RESOURCE_FILE");
		expect(error.message).toContain("declared in infra/app.ts");
		expect(error.hint).toContain("Move Greeting to a file of its own");
	} finally {
		await app.cleanup();
	}
}, 60_000);
