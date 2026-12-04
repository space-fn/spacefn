---
title: assets/
icon: browser
---

# app/assets/

The browser's entries. Each script or stylesheet directly in the folder is an entry that Vite bundles, named after its file: `main.ts` is `main`, `site.css` is `site`. Every Effect UI page loads `site`; a Datastar page loads the entries it needs with `assets("name", ...)`.

```txt
app/assets/
├── site.css       @imports the base styles and each feature's: on every page
└── charts.ts      a Datastar page's script, only where it's loaded
```

`.ts`, `.tsx`, `.js` and `.css` files are entries; subfolders, `_` files and tests aren't. Two entries can't share a name (`main.ts` and `main.css`): import the stylesheet from the script instead.

Keep each entry to a few lines that import from `modules/` and `lib/`, so the code lives with its feature:

```ts [app/assets/charts.ts]
import { defineSalesChart } from "#modules/sales/client/sales-chart.ts";

defineSalesChart();
```

```css [app/assets/site.css]
@import "#lib/ui/base.css";
@import "#modules/todos/todos.css";
```

## Loading entries

An Effect UI page gets the `site` entry's tags (`site.css`, `site.ts`, or both) and the browser code that hydrates it, so code a component needs is imported by the component, not loaded as an entry. A page's `<head>` starts from `app/head.ts` (see [Frontend](../../6-guides/4-frontend.md#the-head)).

A Datastar page names its entries:

```ts [lib/ui/layout.ts]
import { html, type HtmlValue } from "spacefn";
import { assets } from "spacefn/assets";

export const layout = (title: string, body: HtmlValue, head: HtmlValue = "") =>
	html`<!doctype html>
		<html lang="en">
			<head>
				<title>${title}</title>
				${assets("site")} ${head}
			</head>
			<body>
				${body}
			</body>
		</html>`;
```

`assets(...)` gives the `<script>` and `<link>` tags, in the order you name them, pointing at the sources in dev and at the hashed files in a build. The names are typed from this folder, so a misspelt or deleted entry is a type error.

Read more in [Frontend](../../6-guides/4-frontend.md).
