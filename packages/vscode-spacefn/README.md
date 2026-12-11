# spacefn VS Code extension

Editor support for spacefn Apps. It covers SQL and CSS in templates, Datastar, the Kit and its theme tokens, jumps between Pages, handlers and classes, and commands that run the `space` CLI.

## Features

### SQL

- Diagnostics, completion, hover and go-to-definition in `app/db/<name>/queries/*.sql` and in `` sql`...` `` templates.
- A template is checked against the database its file imports (`#space/db/<name>.ts`). If the file imports none, it is checked against the App's only database.
- Templates built with `sql("table")` or `sql.in(...)` are skipped.

### CSS

- Diagnostics, hover and completion inside `` css`...` `` templates and in the `<style>` tags of `` html`...` `` templates.
- A `${...}` there stands for a value, a selector or whole rules. Problems that touch one aren't reported.

### Datastar

- **Hover:** docs for each plugin, modifier and action.
- **Signals:** `$` completes the signals a template declares (`data-signals`, `data-bind`, `data-ref`, `data-computed`, `data-indicator`).
- **Undeclared signals:** a warning on a `$signal` the template never declares. The warning is skipped when a `${...}` hole could declare it.
- **Typos:** only attributes with Datastar syntax are checked, meaning a `:` key or `__` modifiers. A name one or two edits from a plugin, such as `data-shwo`, gets a quick fix.

### Kit

- **Classes:** `ui-<name>` classes complete and hover with their `data-variant` and `data-size` values. This works in `class="…"`, in `.class("…")` of Effect UI builders, and in `el(…)` attributes.
- **Variants and sizes:** a `data-variant` or `data-size` value completes from the classes on the same element.
- **Source:** everything is read from the `spacefn/ui/kit.css` the App installed, so the editor follows the App's spacefn version.

### Theme tokens

- **Completion:** `var(--…)` completes the Kit's tokens and the ones each `theme.css` in the App sets.
- **Hover:** shows a token's value, where it is set, and a swatch of its colour. A `light-dark()` pair shows both swatches.
- **Colour pickers:** colours in `css` templates and `<style>` tags get the editor's picker.

### Navigation

Go to Definition works on:

- `AppRoute.X` and an `href="/…"`, which go to the Page.
- A Query or Command, which goes to its handler in `api.server.ts`. From the handler it goes back to the declaration.
- `Model.ref`, a Job or an Event, which goes to its class.

### CodeLenses

- **Pretend · Run** on each migration.
- **Open in Observe** on each Page and Query, which opens Observe's requests filtered by its route or name.

## Commands

Commands run `space` in a terminal at the App's root. They go through the project's package manager (`pnpm exec space`, `yarn space`, `bun x space` or `npm exec -- space`), never `npx`.

| Command                          | Runs                                                      |
| -------------------------------- | --------------------------------------------------------- |
| spacefn: Make…                   | `space make:<kind> <Name>`, with a pick and a name prompt |
| spacefn: Make Theme from a Link… | `space make:theme --from <link>`                          |
| spacefn: Migrate                 | `space migrate`                                           |
| spacefn: Migrate (Pretend)       | `space migrate --pretend`                                 |
| spacefn: Migrate and Seed        | `space migrate --seed`                                    |
| spacefn: Migrate Fresh…          | `space migrate:fresh`, optionally with `--seed`           |
| spacefn: Migration Status        | `space migrate:status`                                    |
| spacefn: Seed Database           | `space db:seed`                                           |
| spacefn: List Routes             | `space route:list`                                        |
| spacefn: Check                   | `space check`                                             |
| spacefn: Generate .space/        | `space gen`                                               |
| spacefn: Open Observe            | Opens Observe in the browser                              |

## Settings

- `spacefn.datastar.validate` sets how `data-*` attributes in `html` templates are checked:
  - `"datastar-only"` (the default) checks only attributes with Datastar syntax, plus hints for plugin typos.
  - `"strict"` warns on every `data-*` attribute that is not a Datastar plugin.
  - `"off"` turns the checks off.
- `spacefn.observe.url` is where `space dev` serves Observe. The default is `http://localhost:4318`.

## Activation

The extension activates for workspaces containing `configs/vite.ts`, and for SQL, JS and TS files. Language features treat the nearest folder whose `package.json` depends on `spacefn` as the App's root. Commands run in the folder that holds `configs/vite.ts`.

## Installation

```bash
code --install-extension wai-lin.vscode-spacefn
```

## Grammars

The extension ships TextMate injection grammars for SQL, CSS and Datastar inside template literals. They live in `src/grammars/`.
