import { join } from "node:path";

import { Effect } from "effect";
import type { AppConfig } from "spacefn/internal/codegen";
import { createBuilder } from "vite";

/**
 * `space build`: `vite build` with `configs/vite.ts`, into `dist/`, for one App
 * on Node: the client and the server bundle, run with `bun` or `node dist/server/index.js`.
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
