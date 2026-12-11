---
title: app/public/
icon: world-www
---

# app/public/

`app/public/` holds files served as they are, at the app's root URL: `app/public/favicon.svg` is `/favicon.svg`, and `app/public/images/og.png` is `/images/og.png`. The build copies them unchanged, without hashed names.

```txt
app/public/
├── favicon.svg            /favicon.svg
├── robots.txt             /robots.txt
└── images/
    └── og.png             /images/og.png
```

Why not import every file instead? Because some files need a URL that never changes: a favicon, `robots.txt`, files under `.well-known/`, an image another site links to. Use `app/public/` for those. Import everything else from [`app/assets/`](6-assets.md), so it gets a hashed name and browsers can keep it for good.

The new app's `<head>` links its favicon by its fixed URL:

```ts [app/head.ts]
import { Head } from "effect/ui";
import { HtmlHead } from "effect/ui/html";

export default [
	HtmlHead.lang("en"),
	Head.title("Todos"),
	HtmlHead.link({ rel: "icon", href: "/favicon.svg", type: "image/svg+xml" }),
];
```

## With several Apps

Each App serves its own files: [several Apps](../../8-cloudflare/5-apps.md) have `app/<name>/public/`, so the web App's favicon and the admin App's can differ. A file both need goes in each folder.

```txt
app/
├── web/
│   └── public/
│       ├── favicon.svg    the web App's /favicon.svg
│       └── robots.txt
└── admin/
    └── public/
        └── favicon.svg    the admin App's /favicon.svg
```

A `public/` at the app root, where it used to be, stops `space gen` with `PUBLIC_AT_ROOT`: move it into the App's folder.

## Served before the app

A public file is answered before any route runs: by Cloudflare's assets on Cloudflare, and by `Middleware.staticFiles()` in the entry's `before` on Bun. So a public file at a route's URL would hide the route, and `space gen` stops with `PUBLIC_SHADOWS_ROUTE` instead. An HTML file counts at its clean URL too: `app/public/about.html` is also `/about`, so it clashes with `app/routes/about.ts`.

A file whose name starts with `.`, such as `.env`, is never served. Only `.well-known/` is.

Public files are sent with `cache-control: no-cache`, so the browser asks each time whether the file changed. Files from `app/assets/` are under `/assets/` with hashed names, and are cached for a year.
