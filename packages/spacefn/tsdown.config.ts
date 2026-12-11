import { defineConfig, type UserConfig } from "tsdown";

/**
 * One build per area, each typed with its runtime's globals. The targets
 * import the core by name (`spacefn`, `spacefn/internal/runtime`), so they share the
 * core's files instead of bundling a copy.
 */
const area = (entry: Record<string, string>, tsconfig = "tsconfig.json"): UserConfig => ({
	entry,
	tsconfig,
	format: "esm",
	dts: true,
	// Until TypeScript 7.1 is released (it is in beta); then remove.
	suppressWarnings: ["The `tsgo` generator on TypeScript 7.0 is deprecated"],
	// `pnpm build` empties dist/ first, then runs the builds one at a time: tsgo needs ~5 GB each.
	clean: false,
	deps: { neverBundle: [/^spacefn(\/|$)/] },
});

export default defineConfig([
	{
		// The Kit's stylesheet and the component sheets it imports, at their paths, and `md.d.ts`.
		copy: [
			{ from: "src/kit/**/*.css", to: "dist", flatten: false },
			{ from: "src/md.d.ts", to: "dist" },
		],
		// The `*.md` module type, which src/index.ts references but its bundled types drop.
		banner: ({ fileName }) =>
			fileName === "index.d.mts" ? { dts: '/// <reference path="./md.d.ts" />' } : undefined,
		...area({
			index: "src/index.ts",
			datastar: "src/datastar.ts",
			html: "src/html.ts",
			errors: "src/errors.ts",
			ui: "src/ui.ts",
			"ui-internal": "src/ui-internal.ts",
			"kit/index": "src/kit/index.ts",
			"kit/html": "src/kit/html.ts",
			"kit/client": "src/kit/client.ts",
			"kit/internal": "src/kit/internal.ts",
			testing: "src/testing/index.ts",
			entries: "src/entries.ts",
			assets: "src/assets.ts",
			platform: "src/platform.ts",
			libsql: "src/libsql.ts",
			postgres: "src/postgres.ts",
			observe: "src/observe.ts",
			"observe/runtime": "src/observe/runtime.ts",
			"codegen/index": "src/codegen/index.ts",
			runtime: "src/runtime.ts",
			sharp: "src/services/images-sharp.ts",
			"sql/index": "src/sql/index.ts",
			"sql/node/index": "src/sql/node/index.ts",
		}),
	},
	area(
		{
			"cloudflare/index": "src/cloudflare/index.ts",
			"cloudflare/runtime": "src/cloudflare/runtime.ts",
		},
		"tsconfig.cloudflare.json",
	),
	area(
		{ "bun/index": "src/bun/index.ts", "bun/runtime": "src/bun/runtime.ts" },
		"tsconfig.bun.json",
	),
	area({
		vite: "src/infra/public/vite.ts",
		"infra/cli": "src/infra/cli.ts",
		"infra/dev-bun": "src/infra/dev-bun.ts",
		cloudflare: "src/infra/public/cloudflare.ts",
	}),
]);
