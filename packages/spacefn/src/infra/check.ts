import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseEnv } from "node:util";

import { type Config, ConfigProvider, Effect } from "effect";
import { formatSpaceError, SpaceError } from "spacefn";
import { loadPlan, renderApp, type AppPlan, type StackConfig } from "spacefn/internal/codegen";

import { CONFIG_DIR, INFRA_FILE, loadInfra } from "./load-infra.ts";
import { addCommand, detectPackageManager } from "./package-manager.ts";
import { packageDir } from "./process.ts";

export interface Check {
	readonly level: "ok" | "warn" | "fail";
	readonly message: string;
}

const ok = (message: string): Check => ({ level: "ok", message });
const warn = (message: string): Check => ({ level: "warn", message });
const fail = (message: string): Check => ({ level: "fail", message });

const MIN_NODE = 22;

const checkNode = (): Check => {
	const major = Number(process.versions.node.split(".")[0]);
	return major >= MIN_NODE
		? ok(`Node ${process.versions.node}`)
		: fail(`Node ${process.versions.node} is too old: spacefn needs ${MIN_NODE} or later`);
};

/** Whether `.space/` holds what `space gen` would write now. */
const checkGenerated = async (root: string, plans: readonly AppPlan[]): Promise<Check> => {
	for (const [file, content] of Object.entries(renderApp(plans))) {
		const current = await readFile(join(root, ".space", file), "utf8").catch(() => undefined);
		if (current !== content)
			return warn(".space/ is out of date: run space gen (space dev does it too)");
	}
	return ok(".space/ is up to date");
};

/** `infra/app.ts` imports Alchemy and its Platforms' providers, so the app installs them. */
const checkProvider = (root: string, plans: readonly AppPlan[]): Check => {
	const providers = [
		...new Set(
			plans.map((plan) =>
				plan.platform === "cloudflare" ? "@alchemy.run/cloudflare" : "@alchemy.run/docker",
			),
		),
	];
	const missing = ["alchemy", ...providers].filter((name) => !packageDir(root, name));
	if (missing.length === 0) return ok(`alchemy and ${providers.join(" and ")} are installed`);
	const install = addCommand(detectPackageManager(root), missing, true).join(" ");
	return fail(`${missing.join(" and ")} isn't installed; ${INFRA_FILE} needs it: ${install}`);
};

/** Alchemy's local state lands in `.alchemy/` at the root: deploy records, not for git. */
const checkStateIgnored = async (root: string): Promise<Check> => {
	const gitignore = await readFile(join(root, ".gitignore"), "utf8").catch(() => "");
	return gitignore.split("\n").some((line) => /^\/?\.alchemy\/?\s*$/.test(line))
		? ok(".alchemy/ is in .gitignore")
		: warn("Add .alchemy/ to .gitignore: Alchemy keeps local state and dev data there");
};

const has = (command: string, args: string[]) => spawnSync(command, args).status === 0;

/** Bun, and Docker for a Stack that deploys Bun Apps to it; an app in `config/` deploys without. */
const checkTools = (plans: readonly AppPlan[], stacked: boolean): Check[] =>
	plans.some((plan) => plan.platform === "bun")
		? [
				has("bun", ["--version"])
					? ok("Bun is installed")
					: fail("Bun isn't installed; space dev runs Bun Apps on it: https://bun.sh"),
				...(stacked
					? [
							has("docker", ["info"])
								? ok("Docker is running")
								: warn("Docker isn't running; space deploy needs it for the Bun Platform"),
						]
					: []),
			]
		: [];

/** The variables a command reads: the environment, then `.env` or `.env.<stage>`. */
const envValues = async (root: string, stage?: string) => {
	const file = join(root, stage ? `.env.${stage}` : ".env");
	const local = existsSync(file) ? parseEnv(await readFile(file, "utf8")) : {};
	return { ...process.env, ...local };
};

/**
 * Whether the env variables the Apps use read from `.env` and the environment
 * as dev would, or with a `stage` from `.env.<stage>` as its deploy would.
 * Their `infra/` files are imported, as a deploy imports them.
 */
const checkEnv = async (
	root: string,
	plans: readonly AppPlan[],
	stage?: string,
): Promise<Check> => {
	const used = new Map<string, { file: string; exportName: string }>();
	for (const plan of plans)
		for (const resource of plan.resources)
			if (resource.info.kind === "env") used.set(resource.info.key, resource);
	if (used.size === 0) return ok("No App uses an env variable");
	const name = stage ? `.env.${stage}` : ".env";
	const provider = ConfigProvider.fromUnknown(await envValues(root, stage));
	const { runnerImport } = await import("vite");
	const problems: string[] = [];
	for (const { file, exportName } of used.values()) {
		try {
			const { module } = await runnerImport<Record<string, { config: Config.Config<unknown> }>>(
				join(root, file),
				{ root, configFile: false, logLevel: "silent" },
			);
			await Effect.runPromise(
				Effect.gen(function* () {
					yield* module[exportName]!.config;
				}).pipe(Effect.provide(ConfigProvider.layer(provider))),
			);
		} catch (error) {
			problems.push(
				`${exportName}: ${String(error instanceof Error ? error.message || error : error)
					.replace(/^ConfigError\((SchemaError\()?|\)+$/g, "")
					.replace(/\s+/g, " ")}`,
			);
		}
	}
	if (problems.length === 0)
		return ok(`The env variables the Apps use read from ${name} and the environment`);
	return stage
		? fail(
				`Env variables don't read for stage ${stage} (set them in ${name} or the environment, or give a default): ${problems.join("; ")}`,
			)
		: warn(
				`Env variables don't read in dev (set them in .env or give a default): ${problems.join("; ")}`,
			);
};

/**
 * Whether each libSQL database an App opens on Cloudflare has its URL: the
 * Worker has no file to fall back on, so without `DB_<NAME>_URL` it starts and
 * then fails every request. Nothing to say when no App has one.
 */
export const checkDatabaseUrls = (
	plans: readonly AppPlan[],
	values: Readonly<Record<string, string | undefined>>,
	stage?: string,
): Check | undefined => {
	const dbs = plans.flatMap((plan) =>
		plan.platform === "cloudflare"
			? plan.db.filter((db) => db.driver === "libsql" && db.open !== "manual")
			: [],
	);
	if (dbs.length === 0) return undefined;
	const name = stage ? `.env.${stage}` : ".env";
	const missing = [...new Set(dbs.map((db) => `${db.binding}_URL`))].filter((key) => !values[key]);
	if (missing.length === 0) return ok(`The libSQL databases on Cloudflare have their URLs`);
	const message = `A libSQL database on Cloudflare needs its URL, which ${name} and the environment don't set: ${missing.join(", ")}. Set it, or use driver: "d1"`;
	return stage ? fail(message) : warn(message);
};

/** `space check`: everything dev and deploy need, checked. */
export const checkProject = async (root: string, stage?: string): Promise<readonly Check[]> => {
	const checks: Check[] = [checkNode()];
	let stack: StackConfig;
	let plans: readonly AppPlan[];
	try {
		stack = await Effect.runPromise(loadInfra(root));
		plans = await Effect.runPromise(loadPlan(root, "dev", stack));
	} catch (error) {
		const cause = (error as { cause?: unknown }).cause ?? error;
		checks.push(fail(cause instanceof SpaceError ? formatSpaceError(cause) : String(cause)));
		return checks;
	}
	// Only a Stack in infra/app.ts deploys through Alchemy; an app in config/ has no Stack.
	const stacked = existsSync(join(root, INFRA_FILE));
	const apps = plans.map((plan) => `${plan.name} on ${plan.platform}`).join(", ");
	checks.push(ok(`${stacked ? INFRA_FILE : `${CONFIG_DIR}/`} and app/ check out (${apps})`));
	const generated = await checkGenerated(root, plans);
	checks.push(generated);
	if (stacked) {
		checks.push(checkProvider(root, plans));
		checks.push(await checkStateIgnored(root));
	}
	checks.push(...checkTools(plans, stacked));
	const urls = checkDatabaseUrls(plans, await envValues(root, stage), stage);
	if (urls) checks.push(urls);
	checks.push(await checkEnv(root, plans, stage));
	return checks;
};

const MARK = { ok: "✓", warn: "!", fail: "✗" } as const;

export const formatChecks = (checks: readonly Check[]): string =>
	["space check", ...checks.map((check) => `  ${MARK[check.level]} ${check.message}`)].join("\n");
