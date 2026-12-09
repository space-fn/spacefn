import { join } from "node:path";

import { Effect } from "effect";
import type { AppConfig } from "spacefn/internal/codegen";
import { createBuilder } from "vite";

/** Where `space build` writes an App, from the app root: `dist/` in a Stack of one App, else `dist/<app>/`. */
export const distDir = (out: string) => join("dist", out);

/**
 * `space build`: `vite build` with `configs/vite.ts`, into `distDir`, for one App
 * on Bun: the client and the server bundle, run with `bun` or `node <dist>/server/index.js`.
 */
export const build = (root: string, app: AppConfig): Effect.Effect<void, unknown> =>
	Effect.tryPromise({
		try: async () => {
			const previous = process.env.SPACE_APP;
			process.env.SPACE_APP = app.name;
			try {
				const builder = await createBuilder({ configFile: join(root, "configs", "vite.ts"), root });
				await builder.buildApp();
			} finally {
				if (previous === undefined) delete process.env.SPACE_APP;
				else process.env.SPACE_APP = previous;
			}
		},
		catch: (error) => error,
	});
