import { spawn, spawnSync } from "node:child_process";
import { mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { gen, type StackConfig } from "spacefn/internal/codegen";

import { devApp, loadInfra } from "../../src/infra/load-infra.ts";
import { addObserve, fixtureApp, space } from "./fixture.ts";

it("boots a Bun App with no Resources from app/ alone", async () => {
	const app = await fixtureApp("lightningcss");
	try {
		const stack = await Effect.runPromise(loadInfra(app.root));
		expect(stack.apps).toMatchObject([{ name: "lightningcss", platform: "bun", uses: [] }]);
	} finally {
		await app.cleanup();
	}
});

it("boots a Bun App from config/, naming every missing env variable at once", async () => {
	const app = await fixtureApp("starter");
	try {
		const { root } = app;
		await addObserve(root);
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
		await rm(join(root, "app/routes/counter.test.ts"));
		await rm(join(root, "modules/todos/todos.test.ts"));

		const stack = await Effect.runPromise(loadInfra(root));
		expect(stack.name).toBe("starter");
		expect(stack.apps.map((each) => each.name)).toEqual(["starter", "observe"]);
		expect(stack.apps[0]).toMatchObject({ name: "starter", platform: "bun", dir: "app" });
		expect(stack.apps[0]!.uses.map((used) => `${used.file}#${used.exportName}`)).toEqual([
			"config/db.ts#Main",
			"config/env.ts#Greeting",
			"config/env.ts#AppKey",
			"config/env.ts#AppUrl",
			"config/observe.ts#Dashboard",
		]);
		// Observe is an App of its own, its Database on Postgres (PGlite locally).
		expect(stack.apps[1]).toMatchObject({
			platform: "bun",
			out: "observe",
			uses: [],
			observe: { file: "config/observe.ts", exportName: "Dashboard", driver: "postgres" },
		});
		expect(stack.databases.map((db) => db.name)).toEqual(["main"]);
		expect(await readFile(join(root, ".env.example"), "utf8")).toContain(
			"GREETING=Hello\nAPP_KEY= # secret\nAPP_URL=\n",
		);

		await Effect.runPromise(gen(root, "dev", stack));
		const build = space(root, ["build"]);
		expect(await build.exited, build.log()).toBe(0);
		// What installing a build's server does: its dependencies, beside the bundle. PGlite is
		// left out of the bundle since it reads its wasm beside its own module.
		const install = async (server: string) => {
			expect(await readFile(join(root, server, "package.json"), "utf8")).toContain(
				'"@effect/sql-pglite"',
			);
			for (const [scope, name] of [
				["@libsql", "client"],
				["@effect", "sql-pglite"],
			] as const) {
				const from = new URL(`../../node_modules/${scope}/${name}`, import.meta.url);
				await mkdir(join(root, server, "node_modules", scope), { recursive: true });
				await symlink(
					await realpath(fileURLToPath(from)),
					join(root, server, "node_modules", scope, name),
				);
			}
		};
		await install("dist/server");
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

		// Observe, built and booted as an App of its own, keeps a trace in its PGlite.
		const observeBuild = space(root, ["build", "--app", "observe"]);
		expect(await observeBuild.exited, observeBuild.log()).toBe(0);
		await install("dist/observe/server");
		const observe = spawn(process.execPath, ["dist/observe/server/index.js"], {
			cwd: root,
			env: { ...env, OBSERVE_TOKEN: "observe-secret" },
		});
		try {
			const url = await new Promise<string>((resolve, reject) => {
				let out = "";
				observe.stdout.on("data", (chunk: Buffer) => {
					out += chunk.toString();
					const found = /is listening on (\S+)/.exec(out);
					if (found) resolve(found[1]!);
				});
				observe.stderr.on("data", (chunk: Buffer) => void (out += chunk.toString()));
				observe.on("exit", () => reject(new Error(`Observe exited:\n${out}`)));
			});
			const traces = {
				resourceSpans: [
					{
						resource: { attributes: [{ key: "app", value: { stringValue: "starter" } }] },
						scopeSpans: [
							{
								spans: [
									{
										traceId: "0af7651916cd43dd8448eb211c80319c",
										spanId: "b7ad6b7169203331",
										name: "Page /from-the-app",
										kind: 2,
										startTimeUnixNano: `${Date.now()}000000`,
										endTimeUnixNano: `${Date.now() + 5}000000`,
									},
								],
							},
						],
					},
				],
			};
			const sent = await fetch(new URL("v1/traces", url), {
				method: "POST",
				headers: { authorization: "Bearer observe-secret", "content-type": "application/json" },
				body: JSON.stringify(traces),
			});
			expect(sent.status).toBe(200);
			const signIn = await fetch(new URL("login", url), {
				method: "POST",
				body: new URLSearchParams({ token: "observe-secret", to: "/requests" }),
				redirect: "manual",
			});
			const cookie = signIn.headers.get("set-cookie")?.split(";")[0] ?? "";
			const requests = await fetch(new URL("requests", url), { headers: { cookie } });
			expect(await requests.text()).toContain("/from-the-app");
		} finally {
			observe.kill();
		}
	} finally {
		await app.cleanup();
	}
}, 120_000);

it("refuses a Resource declared in infra/app.ts, which the App's code would import", async () => {
	const app = await fixtureApp("services-cloudflare");
	try {
		const file = join(app.root, "infra/app.ts");
		const stack = (await readFile(file, "utf8"))
			.replace(
				'import { App, Cloudflare, Stack } from "spacefn/cloudflare";',
				'import { App, Cloudflare, Stack } from "spacefn/cloudflare";\nimport { Env } from "spacefn";',
			)
			.replace(
				"uses: [Greeting, ApiKey, Main, Jobs, Files]",
				"uses: [Farewell, ApiKey, Main, Jobs, Files]",
			)
			.replace(
				"export const Services",
				'export const Farewell = Env.string("FAREWELL");\nexport const Services',
			);
		expect(stack).toContain("uses: [Farewell, ApiKey, Main, Jobs, Files]");
		await writeFile(file, stack);
		const error = await Effect.runPromise(Effect.flip(loadInfra(app.root)));
		expect(error.code).toBe("INFRA_RESOURCE_FILE");
		expect(error.message).toContain("declared in infra/app.ts");
		expect(error.hint).toContain("Move Farewell to a file of its own");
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
