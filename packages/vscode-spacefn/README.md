# spacefn VS Code extension

Language support for spacefn projects: SQL diagnostics in query files and `` sql`...` `` templates, CSS diagnostics/completion/hover inside `` css`...` `` templates and `<style>` tags, Datastar attribute validation in `` html`...` ``, and custom-property completion from a project's `variables.css`.

## Features

- SQL diagnostics, completion, hover and go-to-definition in `app/db/<name>/queries/*.sql` and in `` sql`...` `` templates. A template is checked against the database the file imports (`#space/db/<name>.ts`), or the app's only one; templates built with `sql("table")` or `sql.in(...)` are skipped
- CSS diagnostics, hover, and completion inside `css` templates and in the `<style>` tags of `html` templates. A `${...}` there stands for a value, a selector or whole rules; problems that touch one aren't reported. A `<style>` with a `type` other than `text/css` is skipped
- Datastar checks in `html` tagged templates. Only attributes with Datastar syntax, a `:` key (`data-on:click`) or `__` modifiers (`data-on:input__debounce.300ms`), are checked against Datastar 1.0's plugins and modifiers. A plain `data-variant` or `data-size` is an ordinary data attribute and is left alone. A name one or two edits from a plugin (`data-shwo`) gets a hint and a quick fix to `data-show`
- Commands that run the `space` CLI

## Installation

Install from the VS Code Marketplace or from this repository:

```bash
code --install-extension wai-lin.vscode-spacefn
```

## Start a new spacefn project

Create a new app with the scaffolder and then run it locally:

```bash
# It is recommended to run with `npm` to avoid `pnpm` caching the old versions
npm create spacefn@latest my-app
cd my-app
pnpm install
pnpm space dev
```

## Commands

Each runs the CLI in a terminal:

- **spacefn: Check** — `space check`
- **spacefn: Database Status** — `space migrate:status`
- **spacefn: Generate .space/** — `space gen`

## Settings

- `spacefn.datastar.validate` — how `data-*` attributes in `html` templates are checked:
  - `"datastar-only"` (default): only attributes with Datastar syntax, plus hints for plugin typos.
  - `"strict"`: warns on every `data-*` attribute that is not a Datastar plugin.
  - `"off"`: no Datastar checks.

## Activation

Activates for workspaces containing `configs/vite.ts`, and for SQL/JS/TS files. An app's root is the nearest folder whose `package.json` depends on `spacefn`.

## Grammars

Ships TextMate injection grammars for SQL, CSS, and Datastar inside template literals. They are loaded from `src/grammars/`.

## Publishing

The extension package includes a square marketplace icon in `logo.png` for VS Code Marketplace listings.
