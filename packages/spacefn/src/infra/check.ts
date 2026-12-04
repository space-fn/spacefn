import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseEnv } from "node:util";

import { type Config, ConfigProvider, Effect } from "effect";
import { formatSpaceError, SpaceError } from "spacefn";
import { loadPlan, renderApp, type AppPlan, type StackConfig } from "spacefn/internal/codegen";
import { observesDst } from "spacefn/internal/runtime";

import { loadBackground } from "./load-entry.ts";
import { INFRA_FILE, loadInfra } from "./load-infra.ts";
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
				plan.platform === "cloudflare"
					? "@alchemy.run/cloudflare"
					: plan.platform === "aws"
						? "@alchemy.run/aws"
						: "@alchemy.run/docker",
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

const checkTools = (plans: readonly AppPlan[]): Check[] =>
	plans.some((plan) => plan.platform === "node")
		? [
				has("bun", ["--version"])
					? ok("Bun is installed")
					: fail("Bun isn't installed; space dev runs Node Apps on it: https://bun.sh"),
				has("docker", ["info"])
					? ok("Docker is running")
					: warn("Docker isn't running; space deploy needs it for the Node Platform"),
			]
		: [];

/**
 * Whether the env variables the Apps use read from `.env` and the environment
 * as dev would. Their `infra/` files are imported, as a deploy imports them.
 */
const checkEnv = async (root: string, plans: readonly AppPlan[]): Promise<Check> => {
	const used = new Map<string, { file: string; exportName: string }>();
	for (const plan of plans)
		for (const resource of plan.resources)
			if (resource.info.kind === "env") used.set(resource.info.key, resource);
	if (used.size === 0) return ok("No App uses an env variable");
	const file = join(root, ".env");
	const local = existsSync(file) ? parseEnv(await readFile(file, "utf8")) : {};
	const provider = ConfigProvider.fromUnknown({ ...process.env, ...local });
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
	return problems.length === 0
		? ok("The env variables the Apps use read from .env and the environment")
		: warn(
				`Env variables don't read in dev (set them in .env or give a default): ${problems.join("; ")}`,
			);
};

/**
 * Scheduled tasks given in a timezone with daylight saving: their cron is
 * converted to UTC at deploy with the offset of that day, so it runs an hour
 * off for part of the year. The entries are imported, as a deploy does.
 */
const checkSchedule = async (root: string, plans: readonly AppPlan[]): Promise<Check> => {
	const shifting: string[] = [];
	for (const plan of plans) {
		const exit = await Effect.runPromiseExit(loadBackground(root, `${plan.dir}/entry.ts`));
		if (exit._tag === "Failure") continue;
		for (const task of exit.value.schedule)
			if (task.timezone && observesDst(task.timezone))
				shifting.push(`${task.name} (${task.timezone})`);
	}
	return shifting.length === 0
		? ok("No scheduled task shifts with daylight saving")
		: warn(
				`Scheduled tasks run on UTC, converted at deploy, so these shift an hour with daylight saving: ${shifting.join(", ")}`,
			);
};

/** `space check`: everything dev and deploy need, checked. */
export const checkProject = async (root: string): Promise<readonly Check[]> => {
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
	const apps = plans.map((plan) => `${plan.name} on ${plan.platform}`).join(", ");
	checks.push(ok(`${INFRA_FILE} and app/ check out (${apps})`));
	const generated = await checkGenerated(root, plans);
	checks.push(generated);
	checks.push(checkProvider(root, plans));
	checks.push(await checkStateIgnored(root));
	checks.push(...checkTools(plans));
	checks.push(await checkEnv(root, plans));
	if (generated.level === "ok") checks.push(await checkSchedule(root, plans));
	return checks;
};

const MARK = { ok: "✓", warn: "!", fail: "✗" } as const;

export const formatChecks = (checks: readonly Check[]): string =>
	["space check", ...checks.map((check) => `  ${MARK[check.level]} ${check.message}`)].join("\n");
