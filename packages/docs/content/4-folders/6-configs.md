---
title: configs/
icon: settings
---

# configs/

The tools' settings, kept out of the app root. Each file is the tool's own format, so what you know about Vite, Vitest and TypeScript applies as is. What the app is made of, its variables, databases and Platform, is in [`infra/`](0-infra.md).

```txt
configs/
├── vite.ts                    Vite, with spacefn's plugin
├── vitest.ts                  Vitest, merging vite.ts
├── tsconfig.json              TypeScript; the root tsconfig.json extends it
├── Dockerfile                 the image a Node deploy builds (Node only)
└── Dockerfile.dockerignore    what stays out of that image
```

## `vite.ts`

spacefn is a plugin here. It reads the Platform from `infra/app.ts`, so it needs no options. (It takes two: `root`, the app's folder, and `app`, which App of a Stack to serve. Both are found on their own.) Add other plugins beside it:

```ts [configs/vite.ts]
import tailwindcss from "@tailwindcss/vite";
import { space } from "spacefn/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [tailwindcss(), space()] });
```

## `tsconfig.json` and `vitest.ts`

`tsconfig.json`'s `include` lists `infra/`, `app/`, `lib/`, `modules/`, `console/` and `configs/`. Add a folder there when you make another, or TypeScript won't check it.

`vitest.ts` merges `vite.ts`, so tests run with the same plugins, and `spacefn/assets` works in them too. It finds `*.test.ts` in `app/`, `lib/` and `modules/`:

```ts [configs/vitest.ts]
import { defineConfig, mergeConfig } from "vitest/config";

import vite from "./vite.ts";

export default mergeConfig(
	vite,
	defineConfig({ test: { include: ["{app,lib,modules}/**/*.test.ts"] } }),
);
```

Read more in [Configuration](../7-reference/1-config.md).
