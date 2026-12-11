import { spawn, spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

import { packageJson, scaffold, type Platform, toPlatform, VERSIONS } from "../src/scaffold.ts";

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

const create = (platform: Platform) => {
	const dir = join(scratch, `${platform}-${Date.now()}`);
	scaffold(dir, { name: `my-${platform}-app`, platform });
	return dir;
};

describe("scaffold", () => {
	it("takes node as the old name for the Bun Platform", () => {
		expect(toPlatform("bun")).toBe("bun");
		expect(toPlatform("node")).toBe("bun");
		expect(toPlatform("cloudflare")).toBe("cloudflare");
		expect(toPlatform("deno")).toBeUndefined();
	});

	it("gives Cloudflare Alchemy and its provider, and Bun a start script", () => {
		const cloudflare = packageJson({ name: "a", platform: "cloudflare" });
		expect(Object.keys(cloudflare.dependencies)).toEqual(["effect", "spacefn"]);
		// Released together: a new app gets the spacefn of the same release.
		const released = JSON.parse(readFileSync(join(here, "..", "spacefn", "package.json"), "utf8"));
		expect(cloudflare.dependencies.spacefn).toBe(`^${released.version}`);
		expect(cloudflare.devDependencies).toHaveProperty("@alchemy.run/cloudflare");
		expect(cloudflare.devDependencies).toHaveProperty("spacefn-docs", `^${released.version}`);
		const bun = packageJson({ name: "a", platform: "bun", workspace: true });
		expect(bun.dependencies).toEqual({
			effect: "catalog:",
			spacefn: "workspace:*",
		});
		expect(bun.devDependencies).not.toHaveProperty("alchemy");
		expect(bun.scripts).toMatchObject({ build: "space build", start: "space serve" });
		expect(bun.scripts).not.toHaveProperty("deploy");
		expect(cloudflare.scripts).toHaveProperty("deploy", "space deploy");
		expect(bun.devDependencies).toHaveProperty("spacefn-docs", "workspace:*");
		// Only Cloudflare apps install workerd.
		expect(cloudflare.allowScripts).toEqual({ workerd: false });
		expect(bun).not.toHaveProperty("allowScripts");
	});

	it("tells pnpm, like npm, to skip workerd's install script", () => {
		expect(readFileSync(join(create("cloudflare"), "pnpm-workspace.yaml"), "utf8")).toBe(
			"allowBuilds:\n  workerd: false\n",
		);
		expect(existsSync(join(create("bun"), "pnpm-workspace.yaml"))).toBe(false);
	});

	it("writes the app: .gitignore, config/ and package.json, and on Cloudflare its Stack", () => {
		const dir = create("bun");
		expect(readFileSync(join(dir, ".gitignore"), "utf8")).toContain(".space/");
		expect(existsSync(join(dir, "gitignore"))).toBe(false);
		expect(existsSync(join(dir, "infra"))).toBe(false);
		expect(readFileSync(join(dir, "config/db.ts"), "utf8")).toContain('dialect: "postgres"');
		expect(readFileSync(join(dir, "README.md"), "utf8")).toContain("bun space serve");
		expect(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name).toBe("my-bun-app");
		expect(() => scaffold(dir, { name: "x", platform: "bun" })).toThrow("already exists");
		const stack = readFileSync(join(create("cloudflare"), "infra/app.ts"), "utf8");
		expect(stack).toContain('Stack.make("my-cloudflare-app", { platform: Cloudflare,');
	});

	it("installs the versions the repo is built and tested with", () => {
		const json = (path: string) => JSON.parse(readFileSync(join(here, "..", "..", path), "utf8"));
		// The catalog's lines of pnpm-workspace.yaml: `name: version`, the name quoted when scoped.
		const workspace = readFileSync(join(here, "..", "..", "pnpm-workspace.yaml"), "utf8");
		const catalog = Object.fromEntries(
			[
				...workspace
					.split(/^catalog:$/m)[1]!
					.split(/^\S/m)[0]!
					.matchAll(/^ {2}"?([^":]+)"?: (\S+)$/gm),
			].map(([, name, version]) => [name, version]),
		);
		expect(catalog.effect).toBeDefined();
		const pinned: Record<string, string> = {
			...json("package.json").devDependencies,
			...catalog,
		};
		const peers: Record<string, string> = json("packages/spacefn/package.json").peerDependencies;
		for (const [name, version] of Object.entries(VERSIONS)) {
			// A range starts at the version the repo has; a peer of spacefn asks for the same one.
			expect([name, version.replace(/^\^/, "")]).toEqual([name, pinned[name]]);
			if (peers[name] !== undefined) expect([name, version]).toEqual([name, peers[name]]);
		}
	});

	it("refuses a name that is no package or Stack name, and writes nothing", () => {
		for (const name of ["My App", "@acme/web", 'a"b', "../escape", "1st", ""]) {
			const dir = join(scratch, `named-${Date.now()}`);
			expect(() => scaffold(dir, { name, platform: "bun" }), name).toThrow("not a valid app name");
			expect(existsSync(dir)).toBe(false);
		}
	});
});

describe("with --lint", () => {
	it("adds oxlint and oxfmt, their configs and the check script, only when asked", () => {
		const plain = packageJson({ name: "a", platform: "bun" });
		expect(plain.devDependencies).not.toHaveProperty("oxlint");
		expect(plain.scripts).not.toHaveProperty("check");
		const linted = packageJson({ name: "a", platform: "bun", lint: true });
		expect(linted.devDependencies).toHaveProperty("oxlint");
		expect(linted.devDependencies).toHaveProperty("oxfmt");
		expect(linted.scripts.check).toBe(
			"oxfmt -c configs/oxfmt.json --check && oxlint -c configs/oxlint.json && tsrs --noEmit",
		);
	});

	it("starts formatted and lint-free", () => {
		// Outside the repo: both tools skip what the repo's .gitignore lists, .scratch/ included.
		const dir = join(mkdtempSync(join(tmpdir(), "spacefn-lint-")), "app");
		try {
			scaffold(dir, { name: "linted", platform: "cloudflare", lint: true });
			writeFileSync(
				join(dir, "docs", "sample.md"),
				"# Sample\n\n```ts\nyield* Bus.publish();\n```\n",
			);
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

describe.each(["cloudflare", "bun"] as const)("a new %s app", (platform) => {
	const dir = create(platform);

	it("generates, typechecks and passes its own tests", () => {
		expect(sh(dir, process.execPath, [space, "gen"]).code).toBe(0);
		const types = sh(dir, join(here, "..", "..", "node_modules", ".bin", "tsrs"), [
			"--noEmit",
			"-p",
			".",
		]);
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
		// What `bun install` in dist/server does: PGlite, which reads its wasm beside its module.
		for (const pkg of ["@libsql/client", "@effect/sql-pglite"]) {
			const from = realpathSync(join(here, "..", "spacefn", "node_modules", pkg));
			mkdirSync(join(dir, "dist/server/node_modules", dirname(pkg)), { recursive: true });
			symlinkSync(from, join(dir, "dist/server/node_modules", pkg));
		}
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
			expect(await (await rpc("1", "AddTodo", { title: "Ship" })).text()).toContain('"Success"');
			expect(await (await rpc("2", "ListTodos", {})).text()).toContain('"title":"Ship"');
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

	it.each([
		["cloudflare", "starter-cloudflare"],
		["bun", "starter"],
	] as const)(
		"examples/%s's starter is the template; make the same change in both",
		(platform, folder) => {
			const starter = join(here, "..", "..", "examples", folder);
			const fresh = join(scratch, `${folder}-${Date.now()}`);
			scaffold(fresh, { name: folder, platform, workspace: true });
			expect(files(starter).sort()).toEqual(files(fresh).sort());
			for (const file of files(fresh))
				expect(readFileSync(join(starter, file), "utf8"), file).toBe(
					readFileSync(join(fresh, file), "utf8"),
				);
		},
	);
});
