---
title: package.json
icon: package
---

# package.json

`package.json` holds the app's name, its scripts, its dependencies, and the `#` imports that every tool reads. Here is the new app's:

```json [package.json]
{
	"name": "my-app",
	"private": true,
	"type": "module",
	"imports": {
		"#config/*": "./config/*",
		"#lib/*": "./lib/*",
		"#modules/*": "./modules/*",
		"#space/*": "./.space/*"
	},
	"scripts": {
		"postinstall": "space gen",
		"dev": "space dev",
		"build": "space build",
		"start": "space serve",
		"docs": "space docs",
		"test": "vitest run --config configs/vitest.ts",
		"typecheck": "tsrs --noEmit"
	}
}
```

- **`name`** is the app's name: the service name in its logs and traces, and what `space` calls it. On Cloudflare, the Stack's name in `infra/app.ts` names the Workers and everything a deploy creates, and the scripts have `deploy` in place of `start`.
- **`imports`** are Bun's [subpath imports](https://nodejs.org/api/packages.html#subpath-imports). Bun, Node, TypeScript, Vite and Vitest all read them, so no other file needs a path alias. Add one for a folder of your own, such as `"#ui/*": "./src/ui/*"`. `space gen` also looks in each of these folders for `*.server.ts` files.
- **`postinstall`** runs `space gen`, so `.space/` exists as soon as dependencies are installed, in CI too.
- **`test`** runs Vitest with [`configs/vitest.ts`](6-configs.md), and **`typecheck`** checks the types with `tsrs`, a fast TypeScript checker.

When you create the app and say yes to oxlint and oxfmt, three more scripts come with them: `lint`, `fmt`, and `check`, which runs the format check, the linter and the type check in one go.

## Dependencies

The app depends on `spacefn` and `effect`. Its dev dependencies are:

- `vite`, `vitest` and `@effect/vitest`, to serve, build and test;
- `tsrs`, to check types;
- `alchemy` and its provider for the Platform (`@alchemy.run/cloudflare` or `@alchemy.run/docker`), to deploy;
- `spacefn-docs`, which holds these docs and the examples at your spacefn version, for you and your agents to read in `node_modules/spacefn-docs/`.

[`space upgrade`](../7-reference/2-cli.md#upgrading) updates spacefn, the docs, Alchemy and whatever they need newer, together.
