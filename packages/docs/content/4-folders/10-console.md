---
title: console/
icon: terminal
---

# console/

Commands of the app's own, run by `space`. Each file is one, and its path names it:

```txt
console/
├── orders/
│   └── prune.ts       space orders:prune
├── report.ts          space report
└── _shared/           skipped: code the commands share
```

`space make:console orders:prune` writes a file to start from, and `space list` lists the app's commands after `space`'s own.

## A command

Its default export is a `Console.command`:

```ts [console/orders/prune.ts]
import { Effect, Schema } from "effect";
import { Console } from "spacefn";

import { Admin } from "#infra/app.ts";
import { Order } from "#modules/orders/models.ts";

export default Console.command({
	description: "Delete orders left in the cart",
	args: Schema.Struct({ limit: Schema.Number, dryRun: Schema.Boolean }),
	app: Admin,
	run: ({ limit, dryRun }) =>
		Effect.gen(function* () {
			const stale = yield* Order.query().where(Order.status.eq("cart")).limit(limit).get();
			if (!dryRun) yield* Effect.forEach(stale, (order) => order.delete());
			yield* Effect.log(`${dryRun ? "Would delete" : "Deleted"} ${stale.length} orders`);
		}),
});
```

```sh
space orders:prune --limit 100 --dry-run
```

- `args` are its flags: each field is one, in kebab case, so `dryRun` is `--dry-run`. A number or string flag is required unless its field is `Schema.optional`; a `Schema.Boolean` is `false` when left out. `--help` lists them, with the `description`.
- `app` is the App whose services `run` gets: its databases, queues and other Resources. An Effect that needs a Resource the App's `uses` doesn't list is a type error. With one App in the Stack, `app` can be left out.
- It runs on Node, with `.env`. Like `space migrate`, it reaches a libSQL database at its `<BINDING>_URL`; D1 and Durable Object databases are out of its reach.
- A failure prints the error and exits non-zero.

## Names

- `console/a/b.ts` is `space a:b`. Folders and files starting with `_` are skipped.
- A name `space` uses itself, like `console/migrate.ts`, never runs: `space list` flags it, so rename it.
