import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Console, Effect } from "effect";
import type { AppConfig } from "spacefn/internal/codegen";

import { run, spacefnDir } from "./process.ts";

/** The dev-bun script: the source in the workspace, the built file when published. */
const devBunScript = () =>
	extname(fileURLToPath(import.meta.url)) === ".ts"
		? join(spacefnDir(), "src", "infra", "dev-bun.ts")
		: join(spacefnDir(), "dist", "infra", "dev-bun.mjs");

/**
 * `space dev` for an App on Node: Vite inside Bun, so route code runs on Bun
 * as in production. `SPACE_APP` tells the Vite plugin which App it serves.
 */
export const devNode = (
	root: string,
	app: AppConfig,
	port: number | undefined,
	env: Readonly<Record<string, string>> = {},
) =>
	run("bun", [devBunScript(), root, ...(port === undefined ? [] : [String(port)])], {
		cwd: root,
		env: { ...env, SPACE_APP: app.name },
	});

/** Observe's port in `space dev`: OTLP's own, 4318, or the one after the App's. */
export const observePort = (asked: number | undefined) => (asked === undefined ? 4318 : asked + 1);

/**
 * `space dev` for an App on Node that reports to Observe: Observe beside it,
 * each in its own Vite, the App sending to Observe's URL. Either stopping stops both.
 */
export const devNodeWithObserve = (
	root: string,
	app: AppConfig,
	observe: AppConfig,
	port: number | undefined,
) =>
	Effect.gen(function* () {
		const at = observePort(port);
		const url = `http://localhost:${at}`;
		yield* Console.log(`  ➜  Observe: ${url}/`);
		return yield* Effect.raceFirst(
			// Observe's test mail goes to the App's Inboxes.
			devNode(root, observe, at, { SPACE_DEV_APP_URL: `http://localhost:${port ?? 5173}` }),
			devNode(root, app, port, { SPACE_OBSERVE_URL: url }),
		);
	});
