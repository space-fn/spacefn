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

spacefn is a plugin here. It reads the Platform from `infra/app.ts`, so it takes no options. Add other plugins beside it:

```ts [configs/vite.ts]
import tailwindcss from "@tailwindcss/vite";
import { space } from "spacefn/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [tailwindcss(), space()] });
```

## `tsconfig.json` and `vitest.ts`

`include` lists `infra/`, `app/`, `lib/`, `modules/` and `configs/`; add a folder there if you make another. `vitest.ts` merges `vite.ts`, so tests run with the same plugins, and finds `*.test.ts` in `app/`, `modules/` and `lib/`.

Read more in [Configuration](../7-reference/1-config.md).
