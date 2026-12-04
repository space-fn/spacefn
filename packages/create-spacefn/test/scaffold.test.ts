import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

import { packageJson, scaffold, type Target } from "../src/scaffold.ts";

const here = fileURLToPath(new URL("..", import.meta.url));
// Inside the package, so the scaffolded app resolves spacefn from this workspace.
const scratch = join(here, ".scratch");
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const bin = (name: string) => join(here, "node_modules", ".bin", name);
const space = join(here, "..", "spacefn", "src", "infra", "cli.ts");
const sh = (cwd: string, command: string, args: string[]) => {
	const result = spawnSync(command, args, { cwd, encoding: "utf8" });
	return { code: result.status, output: `${result.stdout}${result.stderr}` };
};

const create = (target: Target) => {
	const dir = join(scratch, `${target}-${Date.now()}`);
	scaffold(dir, { name: `my-${target}-app`, target });
	return dir;
};

describe("scaffold", () => {
	it("gives each target its runtime and Alchemy provider", () => {
		const cloudflare = packageJson({ name: "a", target: "cloudflare" });
		expect(Object.keys(cloudflare.dependencies)).toEqual(["effect", "spacefn"]);
		// Released together: a new app gets the spacefn of the same release.
		const released = JSON.parse(readFileSync(join(here, "..", "spacefn", "package.json"), "utf8"));
		expect(cloudflare.dependencies.spacefn).toBe(`^${released.version}`);
		expect(cloudflare.devDependencies).toHaveProperty("@alchemy.run/cloudflare");
		expect(cloudflare.devDependencies).toHaveProperty("spacefn-docs", `^${released.version}`);
		const bun = packageJson({ name: "a", target: "bun", workspace: true });
		expect(bun.dependencies).toEqual({
			effect: "catalog:",
			spacefn: "workspace:*",
		});
		expect(bun.devDependencies).toHaveProperty("@alchemy.run/docker", "catalog:");
		expect(bun.devDependencies).toHaveProperty("spacefn-docs", "workspace:*");
		// Only Cloudflare apps install workerd.
		expect(cloudflare.allowScripts).toEqual({ workerd: false });
		expect(bun).not.toHaveProperty("allowScripts");
	});

	it("writes the app: .gitignore, configs/vite.ts and package.json", () => {
		const dir = create("bun");
		expect(readFileSync(join(dir, ".gitignore"), "utf8")).toContain(".space/");
		expect(existsSync(join(dir, "gitignore"))).toBe(false);
		expect(readFileSync(join(dir, "configs/vite.ts"), "utf8")).toContain(
			'space({ target: "bun" })',
		);
		expect(JSON.parse(readFileSync(join(dir, "app/db/main/config.json"), "utf8"))).toMatchObject({
			driver: "libsql",
			migrateOn: "startup",
		});
		expect(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name).toBe("my-bun-app");
		expect(() => scaffold(dir, { name: "x", target: "bun" })).toThrow("already exists");
	});
});

describe("with --lint", () => {
	it("adds oxlint and oxfmt, their configs and the check script, only when asked", () => {
		const plain = packageJson({ name: "a", target: "bun" });
		expect(plain.devDependencies).not.toHaveProperty("oxlint");
		expect(plain.scripts).not.toHaveProperty("check");
		const linted = packageJson({ name: "a", target: "bun", lint: true });
		expect(linted.devDependencies).toHaveProperty("oxlint");
		expect(linted.devDependencies).toHaveProperty("oxfmt");
		expect(linted.scripts.check).toBe(
			"oxfmt -c configs/oxfmt.json --check && oxlint -c configs/oxlint.json && tsc --noEmit",
		);
	});

	it("starts formatted and lint-free", () => {
		// Outside the repo: both tools skip what the repo's .gitignore lists, .scratch/ included.
		const dir = join(mkdtempSync(join(tmpdir(), "spacefn-lint-")), "app");
		try {
			scaffold(dir, { name: "linted", target: "cloudflare", lint: true });
			expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).toContain("npm run check");
			const tool = (name: string) => join(here, "..", "..", "node_modules", ".bin", name);
			const fmt = sh(dir, tool("oxfmt"), ["-c", "configs/oxfmt.json", "--check"]);
			expect(fmt.output).toContain("All matched files use the correct format");
			expect(fmt.code).toBe(0);
			expect(sh(dir, tool("oxlint"), ["-c", "configs/oxlint.json"]).code).toBe(0);
		} finally {
			rmSync(dirname(dir), { recursive: true, force: true });
		}
	});
});

describe.each(["cloudflare", "bun"] as const)("a new %s app", (target) => {
	const dir = create(target);

	it("generates, typechecks and passes its own tests", () => {
		expect(sh(dir, process.execPath, [space, "gen"]).code).toBe(0);
		const types = sh(dir, bin("tsc"), ["--noEmit", "-p", "."]);
		expect(types.output).toBe("");
		// Without Vitest's shared module cache, which races with the repo's other test runs.
		const tests = sh(dir, bin("vitest"), [
			"run",
			"--config",
			"configs/vitest.ts",
			"--no-fsModuleCache",
		]);
		expect(tests.output).toContain("2 passed");
	}, 120_000);
});

describe.skipIf(spawnSync("bun", ["--version"]).status !== 0)("a new Bun app, built", () => {
	it("serves the todos page with its assets and its commands", async () => {
		const dir = create("bun");
		expect(sh(dir, process.execPath, [space, "build"]).code).toBe(0);
		const port = 4950 + Math.floor(Math.random() * 40);
		const server = spawn("bun", ["dist/server/index.js"], {
			cwd: dir,
			env: { ...process.env, PORT: String(port), SPACE_DATA_DIR: join(dir, ".space", "data") },
			stdio: "ignore",
		});
		try {
			const base = `http://127.0.0.1:${port}`;
			let page = "";
			for (let i = 0; i < 50 && !page; i++) {
				page = await fetch(base).then(
					(r) => r.text(),
					() => "",
				);
				if (!page) await new Promise((r) => setTimeout(r, 100));
			}
			expect(page).toContain("<h1>Hello from spacefn</h1>");
			expect(page).toMatch(/href="\/assets\/site-[\w-]+\.css"/);
			expect(page).toMatch(/src="\/assets\/client-[\w-]+\.js"/);
			// The page's commands and queries, as the browser calls them.
			const rpc = (id: string, tag: string, payload: unknown) =>
				fetch(`${base}/__space/rpc`, {
					method: "POST",
					headers: { origin: base, "content-type": "application/ndjson" },
					body: `${JSON.stringify({ _tag: "Request", id, tag, payload, headers: [] })}\n`,
				});
			expect(await (await rpc("1", "todos/AddTodo", { title: "Ship" })).text()).toContain(
				'"Success"',
			);
			// A live query stays open: read its first chunk, then hang up.
			const live = (await rpc("2", "todos/ListTodos", {})).body!.getReader();
			const first = new TextDecoder().decode((await live.read()).value);
			await live.cancel();
			expect(first).toContain('"title":"Ship"');
			expect(await (await fetch(base)).text()).toContain("Ship");
		} finally {
			server.kill("SIGTERM");
		}
	}, 120_000);
});

describe("the repo's starter examples", () => {
	const files = (dir: string, prefix = ""): string[] =>
		readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap((entry) => {
			const path = prefix ? `${prefix}/${entry.name}` : entry.name;
			if (["node_modules", ".space", ".env"].includes(entry.name)) return [];
			return entry.isDirectory() ? files(dir, path) : [path];
		});

	it.each(["cloudflare", "bun"] as const)(
		"examples/starter-%s is the template; make the same change in both",
		(target) => {
			const starter = join(here, "..", "..", "examples", `starter-${target}`);
			const fresh = join(scratch, `starter-${target}-${Date.now()}`);
			scaffold(fresh, { name: `starter-${target}`, target, workspace: true });
			expect(files(starter).sort()).toEqual(files(fresh).sort());
			for (const file of files(fresh))
				expect(readFileSync(join(starter, file), "utf8"), file).toBe(
					readFileSync(join(fresh, file), "utf8"),
				);
		},
	);
});
