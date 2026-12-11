---
icon: code
---

# Editor

The VS Code extension `wai-lin.vscode-spacefn` knows an App's SQL, Datastar, Kit, theme tokens, Pages and handlers. It also runs the `space` CLI for you.

Why an extension? Much of an App lives in strings and files TypeScript can't see: SQL, Datastar attributes, theme tokens. The extension checks those as you type, so a misspelt column or signal shows up in your editor, not at runtime.

```bash
code --install-extension wai-lin.vscode-spacefn
```

It starts in any workspace that has a `configs/vite.ts`.

## SQL and CSS in templates

`` sql`...` `` templates and the files in `database/<name>/queries/` are checked against your migrations. You get diagnostics, completion of tables and columns, hover, and Go to Definition to the migration that made a column.

`` css`...` `` templates and the `<style>` tags of `` html`...` `` templates get CSS diagnostics, completion, hover and the colour picker. A `${...}` there stands for a value, a selector or whole rules, so problems that touch one aren't reported.

## Datastar

In `` html`...` `` templates:

- **Hover** shows the docs for each `data-*` plugin, modifier and `@action`.
- **`$` completes the signals** the template declares through `data-signals`, `data-bind`, `data-ref`, `data-computed` or `data-indicator`.
- **Undeclared signals:** a `$signal` the template never declares gets a warning. The check stays quiet when a `${...}` hole could declare it, such as a hole between tags or inside `data-signals`.
- **Typos:** a name one or two edits from a plugin, such as `data-shwo`, gets a quick fix.

The `spacefn.datastar.validate` setting picks how strict the checks are:

- `datastar-only`, the default, checks only attributes with a `:` key or `__` modifiers.
- `strict` warns on every unknown `data-*` attribute.
- `off` turns the checks off.

## The Kit

The extension reads the [Kit](11-kit.md) from the `spacefn/ui/kit.css` your App installed. Nothing is hardcoded, so it follows your spacefn version.

- **Classes:** `ui-<name>` completes in a `class="…"`, in an Effect UI `.class("…")`, and in `el(…)` attributes. Hover shows the class's description, its `data-variant` and `data-size` values, and its parts.
- **Variants and sizes:** a `data-variant` or `data-size` value completes from the classes on the same element. `data-variant="` on a `ui-button` offers the button's variants.

```ts
html`<button class="ui-button" data-variant="outline" data-size="sm">Save</button>`;
```

## Theme tokens

`var(--` completes the Kit's tokens and every token your App's `theme.css` sets. The App's value wins over the Kit's.

Hover shows a token's value, the file that sets it, and a swatch of its colour. A `light-dark()` pair shows both swatches, light then dark.

## Go to Definition

| From                                    | To                                       |
| --------------------------------------- | ---------------------------------------- |
| `AppRoute.Settings`, `href="/settings"` | The Page                                 |
| A Query or Command                      | Its handler in `api.server.ts`, and back |
| `Model.ref(User)`, a Job, an Event      | The class's declaration                  |

## CodeLenses

- **Pretend · Run** sits on each migration. Pretend prints the SQL, and Run applies it.
- **Open in Observe** sits on each Page and Query. It opens the requests in [Observe](10-observe.md), filtered by the route or the Query's name. Set `spacefn.observe.url` if `space dev` serves Observe somewhere other than `http://localhost:4318`.

## Commands

The **spacefn:** commands in the Command Palette run `space` in a terminal at the App's root. They go through your package manager, never `npx`:

| Package manager | Runs                |
| --------------- | ------------------- |
| pnpm            | `pnpm exec space`   |
| yarn            | `yarn space`        |
| bun             | `bun x space`       |
| npm             | `npm exec -- space` |

The commands:

- **Make…** asks for the kind (a module, Model, migration, Job, Event and the rest) and the name, then runs `space make:<kind> <Name>`.
- **Make Theme from a Link…** runs `space make:theme --from <link>`.
- **Migrate**, **Migrate (Pretend)**, **Migrate and Seed** and **Migrate Fresh…** run `space migrate` with `--pretend`, `--seed`, or `migrate:fresh`.
- **Migration Status**, **Seed Database**, **List Routes**, **Check** and **Generate .space/** run the matching `space` command.
- **Open Observe** opens the dashboard.
