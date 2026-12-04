import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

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
export const devNode = (root: string, app: AppConfig, port: number | undefined) =>
	run("bun", [devBunScript(), root, ...(port === undefined ? [] : [String(port)])], {
		cwd: root,
		env: { SPACE_APP: app.name },
	});
