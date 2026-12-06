#!/usr/bin/env node
import { basename, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";

import { scaffold, toPlatform } from "./scaffold.ts";

const { values, positionals } = parseArgs({
	allowPositionals: true,
	allowNegative: true,
	options: {
		platform: { type: "string", short: "p" },
		// The old name for --platform.
		target: { type: "string", short: "t" },
		// oxlint and oxfmt; --no-lint skips the question.
		lint: { type: "boolean" },
		// Inside the spacefn repo, for the starter examples: workspace and catalog versions.
		workspace: { type: "boolean" },
	},
});

const name = positionals[0] ?? "spacefn-app";

const askPlatform = async (): Promise<string> => {
	if (!process.stdin.isTTY) return "cloudflare";
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	const answer = (
		await rl.question("Run it on Cloudflare Workers or Node (Bun in Docker)? [cloudflare/node] ")
	).trim();
	rl.close();
	return answer === "node" || answer === "bun" ? "node" : "cloudflare";
};

const askLint = async (): Promise<boolean> => {
	if (!process.stdin.isTTY) return false;
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	const answer = (await rl.question("Add oxlint and oxfmt, to lint and format? [y/N] "))
		.trim()
		.toLowerCase();
	rl.close();
	return answer === "y" || answer === "yes";
};

const chosen = values.platform ?? values.target ?? (await askPlatform());
const platform = toPlatform(chosen);
if (platform === undefined) {
	console.error(`Unknown platform "${chosen}". Use --platform cloudflare or --platform node.`);
	process.exit(1);
}

/** The package manager that ran us, for the next steps. */
const manager = (process.env.npm_config_user_agent ?? "npm").split("/")[0]!;

try {
	const dir = resolve(process.cwd(), name);
	scaffold(dir, {
		// The folder's own name, so `apps/web` makes an App named web.
		name: basename(dir),
		platform,
		workspace: values.workspace ?? false,
		lint: values.lint ?? (await askLint()),
	});
} catch (error) {
	console.error(error instanceof Error ? error.message : error);
	process.exit(1);
}

console.log(`Created ${name} for ${platform === "cloudflare" ? "Cloudflare Workers" : "Node (Bun in Docker)"}. Next:

  cd ${name}
  cp .env.example .env
  ${manager} install
  ${manager} run dev
`);
