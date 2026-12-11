import { spawn, spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { Effect } from "effect";
import { gen } from "spacefn/internal/codegen";

import { loadInfra } from "../../src/infra/load-infra.ts";

const spacefn = fileURLToPath(new URL("../..", import.meta.url));

// `.env` is the developer's own, so each copy starts without keys.
const SKIP = new Set(["node_modules", ".space", ".alchemy", "dist", ".env"]);

/**
 * A fresh copy of an app in the repo's `examples/`, freshly generated. Each test
 * gets its own: tests run in parallel, and Vite restarts when `.space/` is rewritten.
 */
export const fixtureApp = async (
	name: "services-cloudflare" | "services-bun" | "mini-shopify" | "starter" | "lightningcss",
) => {
	const example = join(spacefn, "..", "..", "examples", name);
	// The real path, as watchers and process lists name it (macOS's tmpdir is a symlink).
	const root = await realpath(await mkdtemp(join(tmpdir(), `${name}-`)));
	await cp(example, root, { recursive: true, filter: (from) => !SKIP.has(basename(from)) });
	// The packages are linked one by one, so each copy has its own Vite caches.
	const modules = join(example, "node_modules");
	await mkdir(join(root, "node_modules"));
	for (const entry of await readdir(modules))
		if (!entry.startsWith(".") || entry === ".bin")
			await symlink(join(modules, entry), join(root, "node_modules", entry));
	await Effect.runPromise(Effect.flatMap(loadInfra(root), (stack) => gen(root, "dev", stack)));
	const data = await mkdtemp(join(tmpdir(), `space-${name}-`));
	return {
		root,
		data,
		cleanup: async () => {
			await rm(data, { recursive: true, force: true });
			await rm(root, { recursive: true, force: true });
		},
	};
};

/** Adds the Cloudflare starter's Observe to an app in `config/`: Observe is opt-in on Bun. */
export const addObserve = (root: string) =>
	cp(
		join(spacefn, "..", "create-spacefn", "platforms", "cloudflare", "config", "observe.ts"),
		join(root, "config", "observe.ts"),
	);

const cli = join(spacefn, "src", "infra", "cli.ts");

/** Runs the `space` CLI in `cwd`, collecting its output; `input` is written to its stdin, then closed. */
export const space = (
	cwd: string,
	args: readonly string[],
	env: Record<string, string> = {},
	input?: string,
) => {
	let log = "";
	const child = spawn(process.execPath, [cli, ...args], {
		cwd,
		env: { ...process.env, ...env },
		stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
	});
	if (input !== undefined) child.stdin!.end(input);
	child.stdout!.on("data", (chunk) => (log += chunk));
	child.stderr!.on("data", (chunk) => (log += chunk));
	const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
	// In a terminal pnpm sets FORCE_COLOR, so the child colors even what it pipes here.
	return { child, exited, log: () => stripVTControlCharacters(log) };
};

export const until = async (check: () => Promise<boolean> | boolean, ms = 60_000) => {
	for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200)))
		if (await Promise.resolve(check()).catch(() => false)) return;
	throw new Error("timed out");
};

export const text = async (url: string, init?: RequestInit) =>
	(await (await fetch(url, init)).text()).replace(/\s+/g, " ");

/** Processes whose command line contains `pattern`. */
export const processes = (pattern: string) =>
	spawnSync("pgrep", ["-f", pattern], { encoding: "utf8" })
		.stdout.trim()
		.split("\n")
		.filter(Boolean);
