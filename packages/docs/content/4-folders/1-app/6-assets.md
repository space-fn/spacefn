---
title: assets/
icon: browser
---

# app/assets/

`app/assets/` holds what the browser loads: scripts and stylesheets that Vite bundles. Each file directly in the folder is an **entry**, named after its file: `site.css` is `site`, `todos.ts` is `todos`.

Why entries and not one big bundle? So a page loads only what it uses. Every page gets `site`; a page that needs more names it.

```txt
app/assets/
├── site.css       on every page: the Kit, the theme, the base styles, each feature's styles
└── todos.ts       a Datastar page's script, only where that page loads it
```

- `.ts`, `.tsx`, `.js` and `.css` files are entries. Subfolders, files starting with `_`, `.d.ts` files and tests are not.
- Two entries can't share a name, such as `todos.ts` and `todos.css`: their bundles would collide, so `space gen` stops with `ASSETS_DUP_ENTRY`. Import the stylesheet from the script instead.

## Keep entries short

An entry is a few lines that import from `modules/` and `lib/`, so the code itself lives with its feature, next to its tests. The new app's `site.css` is only imports:

```css [app/assets/site.css]
@import "spacefn/ui/kit.css";
@import "../theme.css";
@import "#lib/ui/base.css";
@import "#modules/todos/todos.css";
```

A script entry is the same. This one defines a custom element, `<due-date>`, that a Datastar page uses:

```ts [modules/todos/client/due-date.ts]
/** `<due-date at="2026-12-24">` shows how many days are left, in the browser's own time. */
class DueDate extends HTMLElement {
	connectedCallback() {
		const days = Math.ceil((Date.parse(this.getAttribute("at") ?? "") - Date.now()) / 86_400_000);
		this.textContent = days > 0 ? `in ${days} days` : "due";
	}
}

export const defineDueDate = () => customElements.define("due-date", DueDate);
```

```ts [app/assets/todos.ts]
import { defineDueDate } from "#modules/todos/client/due-date.ts";

defineDueDate();
```

## Loading entries

An **Effect UI page** loads `site` (its `.css`, its `.ts`, or both) and the code that brings the page to life in the browser. You don't name them. Code that one component needs is imported by the component, and Vite bundles it with the pages that use it, so it doesn't need an entry. The rest of the page's `<head>` starts from `app/head.ts`; see [Frontend](../../6-guides/4-frontend.md#the-head).

A **Datastar page** writes its own HTML, so it names its entries with `assets(...)`. A layout in `lib/ui/` keeps that in one place:

```ts [lib/ui/layout.ts]
import { html, type HtmlValue } from "spacefn";
import { assets } from "spacefn/assets";

/** The HTML around a Datastar page. `site` is on every page; `extra` names a page's own entries. */
export const layout = (title: string, body: HtmlValue, extra: HtmlValue = "") =>
	html`<!doctype html>
		<html lang="en">
			<head>
				<meta charset="utf-8" />
				<title>${title}</title>
				${assets("site")} ${extra}
			</head>
			<body>
				${body}
			</body>
		</html>`;
```

```ts [app/routes/todos/due.ts]
import { Effect } from "effect";
import { Endpoint } from "spacefn";
import { assets } from "spacefn/assets";
import { html } from "spacefn/datastar";

import { layout } from "#lib/ui/layout.ts";

export default Endpoint.get({ access: "anyone" }).handle(() =>
	Effect.succeed(
		layout(
			"Due soon",
			html`<p>Write docs: <due-date at="2026-12-24"></due-date></p>`,
			assets("todos"),
		),
	),
);
```

`assets(...)` gives the `<script>` and `<link>` tags, in the order you name them. Under `space dev` they point at the source files; in a build, at the hashed bundles, with their CSS and preloads.

The names are typed from this folder, so `assets("todoz")`, or the name of an entry you deleted, is a type error. Under a Content Security Policy that allows scripts by nonce, end the names with it: `assets("site", "todos", { nonce })`.

Read more in [Frontend](../../6-guides/4-frontend.md).
