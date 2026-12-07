import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import type { StackConfig } from "spacefn/internal/codegen";

import { devApp, loadInfra } from "../../src/infra/load-infra.ts";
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

it.effect("serves the first App of a Stack in space dev without --app", () =>
	Effect.gen(function* () {
		const app = (name: string, platform: string, observe = false) =>
			({ name, platform, observe, dir: `app/${name}`, out: name, uses: [] }) as never;
		const stack = (apps: never[]) =>
			({ name: "s", apps, databases: [], folders: [] }) as StackConfig;
		const node = stack([app("observe", "node", true), app("web", "node"), app("admin", "node")]);
		expect((yield* devApp(node, Option.none()))?.name).toBe("web");
		expect((yield* devApp(node, Option.some("admin")))?.name).toBe("admin");
		// Every App on Cloudflare: Alchemy runs the Stack.
		expect(yield* devApp(stack([app("web", "cloudflare")]), Option.none())).toBeUndefined();
	}),
);
