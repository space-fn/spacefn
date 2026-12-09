---
description: Markdown, HTML, code groups, callouts and diagrams in the docs reader
icon: pencil
---

# Writing docs

`space docs` shows your app's `docs/` folder next to spacefn's docs, and `space dev` serves the same reader at `/__space/docs/`. Pages are Markdown files; edit one and the open page reloads.

Why keep docs in the repo? They change in the same commit as the code they describe, and every teammate reads them beside spacefn's own, with the same search.

## Pages and the sidebar

Every `.md` file in `docs/` is a page, and every folder is a group in the sidebar. A folder's `index.md` (or `README.md`) is its first page and names the group. Groups collapse: the one with the open page starts open, and the reader remembers the ones you open or close.

Number files and folders to put them in reading order. The number orders the sidebar and is left out everywhere else: `2-runbooks/1-deploys.md` is "Deploys" in "Runbooks", at `/runbooks/deploys.md`.

```txt
docs/
├── index.md                the home page
├── 1-architecture.md       /architecture.md
└── 2-runbooks/
    ├── index.md            "Runbooks", the group's title
    ├── 1-deploys.md        /runbooks/deploys.md
    └── 2-incidents.md      /runbooks/incidents.md
```

Without numbers, pages are in name order. Frontmatter `order` overrides the number, and `title` the first `# heading`:

```md [docs/1-architecture.md]
---
title: How it fits together
order: 2
description: One line, shown on the folder's cards
icon: building-bridge
---

# Architecture
```

`icon` puts a [Tabler icon](https://tabler.io/icons) before the page in the sidebar: its name as on the site, such as `rocket`, or `heart-filled` for the filled one. A folder's `index.md` gives the folder its icon. A page without `icon` has none.

Link between pages by their file names, as you would on GitHub: `[deploys](2-runbooks/1-deploys.md)`. The reader sends such a link to the page's URL. Put images next to the pages and link them the same way. Don't give two files in a folder the same name apart from the number, such as `deploys.md` and `1-deploys.md`: only the one without a number is reachable.

## Code

Fenced code is highlighted by [Shiki](https://shiki.style). Name the file in brackets after the language, and list lines to highlight in braces:

````md
```ts [app/routes/health.ts] {4}
import { Effect } from "effect";
import { Endpoint } from "spacefn";

export default Endpoint.get({ access: "anyone" }).handle(() => Effect.succeed({ ok: true }));
```
````

```ts [app/routes/health.ts] {4}
import { Effect } from "effect";
import { Endpoint } from "spacefn";

export default Endpoint.get({ access: "anyone" }).handle(() => Effect.succeed({ ok: true }));
```

Comments mark lines too, and the comment is left out of the page: `// [!code ++]` and `// [!code --]` for a diff, `// [!code highlight]`, `// [!code focus]`, and `// [!code error]` or `// [!code warning]`.

```ts
const limit = 10; // [!code --]
const limit = 50; // [!code ++]
const todos = yield* Todos.list({ limit }); // [!code focus]
```

### Code groups

Wrap blocks in `<code-group>` to show them as tabs. Each tab is named by the block's `[title]`. Choosing a tab chooses it in every group on the page that has one with that name, and the reader remembers it:

````md
<code-group>

```sh [npm]
npm create spacefn@latest my-app
```

```sh [pnpm]
pnpm create spacefn my-app
```

</code-group>
````

<code-group>

```sh [npm]
npm create spacefn@latest my-app
```

```sh [pnpm]
pnpm create spacefn my-app
```

```sh [bun]
bun create spacefn my-app
```

</code-group>

Leave a blank line after `<code-group>` and before `</code-group>`, so the blocks inside are read as Markdown.

## Callouts

GitHub's alerts become callouts. Text after the kind names it:

```md
> [!TIP] Run it in CI
> `space migrate:status` exits non-zero when a migration is pending.
```

> [!NOTE]
> Notes add something worth knowing.

> [!TIP] Run it in CI
> `space migrate:status` exits non-zero when a migration is pending.

> [!IMPORTANT]
> Important is what readers must not miss.

> [!WARNING]
> Warnings are about something that can go wrong.

> [!CAUTION]
> Caution is about something that can't be undone.

## Diagrams

A `mermaid` block draws a diagram in the page's light or dark theme. It reads Mermaid's syntax for 22 diagram types, as [Diagrams](6-diagrams.md) lists. The browser loads the renderer, served with the docs, only when a page has a diagram.

````md
```mermaid
sequenceDiagram
  Browser->>Worker: POST /todos
  Worker->>D1: insert
  Worker-->>Browser: 303 to /todos
```
````

```mermaid
sequenceDiagram
  Browser->>Worker: POST /todos
  Worker->>D1: insert
  Worker-->>Browser: 303 to /todos
```

## Footnotes

`[^name]` refers to a note written anywhere on the page as `[^name]: text`. The notes are numbered as first referred to and follow the page, each with a link back.

```md
Workers start in under 5 ms.[^cold]

[^cold]: Measured on a cold start, with no bindings.
```

## Math

`$…$` writes math inline and `$$…$$`, or a `math` block, on its own line. It is TeX, rendered as MathML, which browsers draw without a script or font. A `$` followed by a digit stays a dollar, so `$5 or $6` is text.

```md
The area is $\pi r^2$.

$$
\sum_{i=1}^{n} i = \frac{n(n+1)}{2}
$$
```

The area is $\pi r^2$.

$$
\sum_{i=1}^{n} i = \frac{n(n+1)}{2}
$$

## HTML

HTML in a page is kept as written, so a page can have anything Markdown lacks. Markdown inside an HTML block works when a blank line follows the opening tag:

```html
<details>
	<summary>What's in .space/?</summary>

	Generated code: the route table, typed queries, and the Worker or server entry.
</details>
```

<details>
<summary>What's in .space/?</summary>

Generated code: the route table, typed queries, and the Worker or server entry.

</details>

A few classes are styled for you:

| Markup                                       | Shows                                                                                                                                                             |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<span class="badge tip">new</span>`         | A badge: <span class="badge">note</span> <span class="badge tip">tip</span> <span class="badge warning">warning</span> <span class="badge caution">caution</span> |
| `<div class="callout tip">`                  | A callout, like `> [!TIP]`, for content an alert can't hold                                                                                                       |
| `<div class="steps">` around `###` headings  | Numbered steps                                                                                                                                                    |
| `<div class="cards">` around a list of links | A grid of cards                                                                                                                                                   |
| `<kbd>⌘</kbd> <kbd>K</kbd>`                  | Keys: <kbd>⌘</kbd> <kbd>K</kbd>                                                                                                                                   |

<div class="steps">

### Write the migration

Add `database/main/migrations/2026_02_01_000000_add_done.ts`.

### Write the query

Add `database/main/queries/todos/mark-done.sql`; `space gen` types it.

### Call it

`yield* MainDb.todos.markDone({ id })` in an Endpoint or a Command's handler.

</div>

<div class="cards">

- [Database](../6-guides/5-database.md)<br>Migrations and typed queries
- [Pages](../6-guides/3-pages.md)<br>Server-rendered pages and forms
- [Testing](../6-guides/9-testing.md)<br>Pages, routes and queries in memory

</div>

A page can also have a `<style>` or a `<script>` of its own, for a small live example.

## Searching

<kbd>⌘</kbd> <kbd>K</kbd> or <kbd>/</kbd> searches both doc sets: page titles, headings, and the text under each heading.
