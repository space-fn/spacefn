import { spawnSync } from "node:child_process";
import { mkdir, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { gen, type StackConfig } from "spacefn/internal/codegen";

import { devApp, loadInfra } from "../../src/infra/load-infra.ts";
import { fixtureApp, space } from "./fixture.ts";

it("boots a Bun App from config/, naming every missing env variable at once", async () => {
	const app = await fixtureApp("starter-bun");
	try {
		// starter-bun's Resources move to config/, with no Stack and no Observe.
		const { root } = app;
		await mkdir(join(root, "config"));
		await rename(join(root, "infra/db.ts"), join(root, "config/db.ts"));
		await writeFile(
			join(root, "config/env.ts"),
			[
				'import { Env } from "spacefn";',
				'export const Greeting = Env.string("GREETING", { default: "Hello" });',
				'export const AppKey = Env.secret("APP_KEY");',
				'export const AppUrl = Env.url("APP_URL");',
				"",
			].join("\n"),
		);
		await rm(join(root, "infra"), { recursive: true });
		await rm(join(root, "app/routes/counter.test.ts"));
		await rm(join(root, "modules/todos/todos.test.ts"));
		const todos = join(root, "modules/todos/todos.ts");
		await writeFile(todos, (await readFile(todos, "utf8")).replace("#infra/", "#config/"));
		const pkg = join(root, "package.json");
		await writeFile(
			pkg,
			(await readFile(pkg, "utf8")).replace('"#infra/*": "./infra/*"', '"#config/*": "./config/*"'),
		);

		const stack = await Effect.runPromise(loadInfra(root));
		expect(stack.name).toBe("starter-bun");
		expect(stack.apps).toHaveLength(1);
		expect(stack.apps[0]).toMatchObject({ name: "starter-bun", platform: "bun", dir: "app" });
		expect(stack.apps[0]!.uses.map((used) => `${used.file}#${used.exportName}`)).toEqual([
			"config/db.ts#Main",
			"config/env.ts#Greeting",
			"config/env.ts#AppKey",
			"config/env.ts#AppUrl",
		]);
		expect(stack.databases.map((db) => db.name)).toEqual(["main"]);
		expect(await readFile(join(root, ".env.example"), "utf8")).toContain(
			"GREETING=Hello\nAPP_KEY= # secret\nAPP_URL=\n",
		);

		await Effect.runPromise(gen(root, "dev", stack));
		const build = space(root, ["build"]);
		expect(await build.exited, build.log()).toBe(0);
		// What installing dist/server does: its one dependency, beside the bundle.
		const libsql = await realpath(
			fileURLToPath(new URL("../../node_modules/@libsql/client", import.meta.url)),
		);
		await mkdir(join(root, "dist/server/node_modules/@libsql"), { recursive: true });
		await symlink(libsql, join(root, "dist/server/node_modules/@libsql/client"));
		const env: NodeJS.ProcessEnv = { ...process.env, SPACE_DATA_DIR: app.data, PORT: "0" };
		delete env.APP_KEY;
		delete env.APP_URL;
		const boot = spawnSync(process.execPath, ["dist/server/index.js"], {
			cwd: root,
			env,
			encoding: "utf8",
			timeout: 30_000,
		});
		expect(boot.status).toBe(1);
		// Deployed, the failure is one JSON line at `error` on stdout.
		const failure = boot.stdout
			.split("\n")
			.filter((line) => line.startsWith("{"))
			.map((line) => JSON.parse(line) as { level: string; message: string })
			.find((log) => log.level === "error");
		expect(failure?.message).toContain(
			"Missing or invalid environment variables: APP_KEY, APP_URL",
		);
		// node reads .env too, under the environment.
		await writeFile(join(root, ".env"), "APP_KEY=base64:abc\nAPP_URL=not a url\n");
		const withEnv = spawnSync(process.execPath, ["dist/server/index.js"], {
			cwd: root,
			env: { ...env, APP_URL: "https://example.com" },
			encoding: "utf8",
			timeout: 10_000,
		});
		expect(withEnv.stdout).not.toContain("Missing or invalid environment variables");
		expect(withEnv.stdout).toContain("is listening on");
	} finally {
		await app.cleanup();
	}
}, 120_000);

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
		const node = stack([app("observe", "bun", true), app("web", "bun"), app("admin", "bun")]);
		expect((yield* devApp(node, Option.none()))?.name).toBe("web");
		expect((yield* devApp(node, Option.some("admin")))?.name).toBe("admin");
		// Every App on Cloudflare: Alchemy runs the Stack.
		expect(yield* devApp(stack([app("web", "cloudflare")]), Option.none())).toBeUndefined();
	}),
);
