---
title: console/
icon: terminal
---

# console/

`console/` holds the app's own commands, which `space` runs. Use one for work you start by hand: pruning old rows, importing a file, sending a report. Each file is one command, and its path names it:

```txt
console/
├── todos/
│   └── prune.ts       space todos:prune
├── report.ts          space report
└── _shared/           skipped: code the commands share
```

`space make:console todos:prune` writes a file to start from, and `space list` lists the app's commands after `space`'s own.

## A command

Its default export is a `Console.command`. This one deletes the todos that are done:

```ts [console/todos/prune.ts]
import { Effect, Schema } from "effect";
import { Console } from "spacefn";

import { Todo } from "#modules/todos/models.ts";

export default Console.command({
	description: "Delete todos that are done",
	args: Schema.Struct({
		limit: Schema.optional(Schema.Number),
		dryRun: Schema.Boolean,
	}),
	run: ({ limit = 100, dryRun }) =>
		Effect.gen(function* () {
			const done = yield* Todo.query().where(Todo.done.eq(true)).limit(limit).get();
			if (!dryRun) yield* Effect.forEach(done, (todo) => todo.delete());
			yield* Effect.log(`${dryRun ? "Would delete" : "Deleted"} ${done.length} todos`);
		}),
});
```

```bash
space todos:prune --dry-run
```

```txt
[09:30:12.401] INFO (#8): Would delete 3 todos
```

- **`args`** are its flags. Each field is one, in kebab case, so `dryRun` is `--dry-run`. A number or string flag is required unless its field is `Schema.optional`; a `Schema.Boolean` is `false` when left out. `--help` lists them, with the `description`.
- **`run`** gets the app's services: its databases, queues and other Resources from `config/`. On Cloudflare, with several Apps in the Stack, `app` names the App whose services it gets.
- **It runs where you run it**, with Bun, and reads `.env` and the environment, so `bun space todos:prune` in a Laravel Cloud command runs against production. Like `space migrate`, it reaches Postgres at `DATABASE_URL`. On Cloudflare, `--stage prod` reads `.env.prod`, and a D1 or Durable Object database is out of its reach.
- **A failure** prints the error and exits non-zero, so a script or CI step that runs it stops.

Keep the work itself in the feature, as everywhere: when a Job or a page needs the same thing, move the body of `run` into `modules/todos/todos.ts` and call it from both.

## Names

- `console/a/b.ts` is `space a:b`. Folders and files starting with `_` are skipped.
- A name `space` uses itself, like `console/migrate.ts`, never runs: `space list` flags it, so rename it.
