---
description: Serve a folder of Markdown with the docs reader, and put Markdown in Pages
icon: book
---

# Docs sites

A **Docs site** is a folder of Markdown that your App serves with the same reader as these docs: the sidebar, search, light and dark, code blocks, callouts and diagrams. A handbook, a help centre or a product's public docs can live in the repo and ship with the App.

Why not a separate docs tool? The site wears your App's Theme, deploys with it, and changes in the same commit as the code it describes.

## Make one

Declare it in `infra/`, list it in the App's `uses`, and mount it with a route file:

```ts [infra/docs.ts]
import { Docs } from "spacefn";

export const Handbook = Docs.make("handbook", { dir: "handbook", title: "Acme handbook" });
```

```ts [infra/app.ts]
import { Handbook } from "./docs.ts";

export const Web = App.make("web", { uses: [Handbook] });
```

```ts [app/routes/docs/[[...path]].ts]
import { Handbook } from "#infra/docs.ts";

export default Handbook.route;
```

The route file's folder is where the site is served: `app/routes/docs/[[...path]].ts` serves `/docs`, `/docs/onboarding` and every page under them, and `app/routes/[[...path]].ts` serves the whole App as a site. `[[...path]]` is an optional catch-all, so it matches the folder itself too. Write the pages as [Writing docs](../7-reference/3-writing-docs.md) says.

The site is rendered when building, never on a request: `space gen` and `space build` write it into `.space/`, so a Worker ships the pages, not the Markdown parser. `space dev` renders it as it starts and again when a page changes, and the open page reloads.

### Options

| Option    | What it does                                                                                  |
| --------- | --------------------------------------------------------------------------------------------- |
| `dir`     | The folder of Markdown, from the app root                                                     |
| `title`   | The name in the header and the tab title. Default the site's name                             |
| `logo`    | The header's logo and the favicon, a URL such as `/logo.svg` from `app/public/`               |
| `image`   | The picture a shared link shows, such as `/og.png`                                            |
| `edit`    | A function from a page's file path to its "Edit this page" link, such as your repo's edit URL |
| `sitemap` | Serve `sitemap.xml` under the site, listing every page                                        |
| `llms`    | Serve `llms.txt` under the site: every page's Markdown link and description, for AI tools     |

Each page has a canonical link and the `og:` and `twitter:` tags a shared link reads, from its title and `description`. Their URLs, and the sitemap's, use the origin the request came to, so the same build is right on a preview URL and on your domain.

Each page is served as Markdown too: add `.md` to its URL. The reader's own files, its script, the diagram renderer and the icons, are served under the site at `_/`, so a site works without any CDN. Don't name a folder `_`.

### Diagrams

A `mermaid` block draws a diagram, from flowcharts and sequences to ER, C4, architecture and mindmaps: [Diagrams](../7-reference/6-diagrams.md) lists the 22 types and the syntax each reads.

## Markdown in a Page

Import a `.md` file in a Page and you get it rendered, highlighted code and all:

```ts
import about from "./about.md";

about.html; // the page as HTML
about.title; // its frontmatter `title`, else its first `# heading`
about.toc; // its `##` and `###` headings: { depth, text, id }
about.frontmatter; // its `key: value` frontmatter, as strings
```

It is rendered when building, like a Docs site, and reloads in `space dev` when you edit it. Put the HTML in the Kit's `prose` class, which styles it as the reader does:

```ts [app/routes/about.ts]
import { Effect } from "effect";
import { Endpoint, html, raw } from "spacefn";

import { layout } from "#lib/ui/layout.ts";

import about from "./about.md";

export default Endpoint.get({ access: "anyone" }).handle(() =>
	Effect.succeed(layout(about.title ?? "About", html`<div class="prose">${raw(about.html)}</div>`)),
);
```

`Ui.prose(h)` is the same block in an Effect UI page. Only import Markdown you wrote: its HTML is kept as written.

Its `mermaid` blocks draw there too, once the page runs the Kit's client: any Effect UI page does, and an Endpoint's page does when its assets call `defineUi()` from `spacefn/ui/client`. The diagram code loads only on a page that shows one; until then, its source shows.

## Markdown at runtime

For Markdown that arrives at runtime, such as comments, issues or a CMS's pages, `spacefn-docs/markdown` renders it on a request, in a Worker or on Bun. It reads the same Markdown as a Docs site: tables, task lists, footnotes, callouts, `<details>`, highlighted code, math and diagrams. It is a separate entry, so an App that doesn't import it ships none of it. Install both packages as dependencies:

```sh
pnpm add spacefn-docs shiki
```

Make a renderer once, with the languages it highlights. Each one you list adds to the Worker, so list only those your users write; a block in any other language shows as plain text:

```ts [lib/markdown.ts]
import typescript from "shiki/langs/typescript.mjs";
import { Markdown } from "spacefn-docs/markdown";

export const md = Markdown.make({ languages: [typescript] });
```

`md.render(source)` returns a Promise of `{ html, title, toc, diagrams }`. Put the HTML in the Kit's `prose` class, as for an imported `.md`:

```ts [app/routes/notes/[id].ts]
import { Effect } from "effect";
import { Endpoint, html, raw } from "spacefn";

import { md } from "#lib/markdown.ts";
import { Notes } from "#lib/notes.ts";
import { layout } from "#lib/ui/layout.ts";

export default Endpoint.get({ access: "anyone" }).handle(({ params }) =>
	Effect.gen(function* () {
		const note = yield* Notes.find(params.id);
		const page = yield* Effect.promise(() => md.render(note.body));
		return layout(note.title, html`<div class="prose">${raw(page.html)}</div>`);
	}),
);
```

#### In a Page

A Page shows it with `Ui.prose(h, { html })`, which takes only `TrustedHtml`, the type of `render`'s `html`, so a visitor's string can't reach it by mistake. Render on the server, in a Query, and declare the field with spacefn's `TrustedHtml` Schema, which keeps the type in the browser:

```ts [modules/notes/api.ts]
import { Schema } from "effect";
import { TrustedHtml } from "spacefn";
import { Query } from "spacefn/ui";

export const NoteBody = Query.make("NoteBody", {
	payload: { id: Schema.String },
	success: Schema.Struct({ html: TrustedHtml, title: Schema.NullOr(Schema.String) }),
	access: "authenticated",
	staleTime: "1 minute",
});
```

```ts [modules/notes/api.server.ts]
export default Api.handle({
	NoteBody: ({ id }) =>
		Notes.find(id).pipe(Effect.flatMap((note) => Effect.promise(() => md.render(note.body)))),
});
```

In the Page's view, with the Query's result in hand:

```ts
Ui.prose(h, { html: note.html });
```

The server writes the markup with the Page, and the browser keeps it as the Page draws again. Diagrams and formulas are drawn by the Page's script, so they show once it runs.

### Untrusted by default

`render` treats the Markdown as written by a stranger, unless you pass `{ trust: "trusted" }`:

- Raw HTML shows as text, except a few bare tags that can't run anything: `<details>` and `<summary>`, `<kbd>`, `<sub>`, `<sup>`, `<mark>`, `<abbr>`, `<b>`, `<i>`, `<s>` and the like. A tag with any attribute shows as text, but `<details open>`. A tag left open is closed at the end.
- Links go only to `http:`, `https:`, `mailto:` or a path, and images only to `http:` or `https:`. Others show their text.
- Links out of the App open in a new tab with `rel="nofollow ugc noopener noreferrer"`.
- Heading and footnote ids start with `user-content-`, so a user's `## Login` can't take your page's `#login`. `{ idPrefix }` sets another.

Diagrams are drawn by the Kit's own renderer, which writes every label as text, so a user's `mermaid` block is as safe as their paragraphs.

### Extensions

Declare a syntax of your own once, and pass it to `make`. `Markdown.inline` matches text, but not in code or links, and `resolve` looks up every match on the page in one call, so a page of mentions is one query:

```ts [lib/markdown.ts]
const Mention = Markdown.inline<User>({
	pattern: /(?<![\w@])@(\w+)/,
	resolve: (handles) => Users.byHandle(handles), // a Map from "@ann" to her User
	render: (match, user) =>
		user ? `<a href="/u/${user.handle}">${Markdown.escape(user.name)}</a>` : Markdown.escape(match[0]),
});

const Chart = Markdown.fence("outpost-chart", {
	render: async (code, meta) => `<figure class="chart">${Markdown.escape(code)}</figure>`,
});

export const md = Markdown.make({ languages: [typescript], extensions: [Mention, Chart] });
```

`render` returns HTML as it is, so escape what came from the user with `Markdown.escape`.

`Markdown.link` claims the links of one scheme, so a mention can be stored the way GitHub shows it, as its link text. Its links render in untrusted Markdown too, and `resolve` gets each target once, with its text:

```ts [lib/markdown.ts]
// [@Ada Lovelace](mention:mem_01JF3Z8K…)
const Member = Markdown.link<User>("mention", {
	resolve: (links) => Users.byId(links.map((link) => link.target)),
	render: (link, user) => `<a class="mention">@${Markdown.escape(user?.name ?? link.text)}</a>`,
});
```

#### What a render looks things up in

A renderer is costly to make, so make it once, but what it looks things up in often depends on the request, such as the tenant's database. Name that context's type on the extension, and each `resolve` gets it, as a fence's `render` does. `make` infers it from the extensions, and then `render` asks for it:

```ts [lib/markdown.ts]
interface Lookup {
	readonly pages: (ids: readonly string[]) => Promise<ReadonlyMap<string, Page>>;
}

const PageLink = Markdown.inline<Page, Lookup>({
	pattern: /\[\[(pag_\w+)\]\]/,
	resolve: (matches, lookup) => lookup.pages(matches),
	render: (match, page) => (page ? `<a href="/p/${page.id}">${Markdown.escape(page.title)}</a>` : Markdown.escape(match[0])),
});

export const md = Markdown.make({ extensions: [PageLink] });

// For each request:
await md.render(body, { context: { pages: (ids) => tenant.pages(ids) } });
```

## Its look

A Docs site, and `prose` anywhere in the App, take their colours and fonts from the App's `theme.css`. A handful of tokens are for docs only, each derived from the Kit's so a new Theme looks right without them:

| Token                   | What it paints                                                         |
| ----------------------- | ---------------------------------------------------------------------- |
| `--docs-text`           | Body text                                                              |
| `--docs-accent`         | Links                                                                  |
| `--docs-accent-soft`    | The current page in the sidebar                                        |
| `--docs-note` and so on | Each kind of callout: `note`, `tip`, `important`, `warning`, `caution` |
| `--docs-diagram-canvas` | The background behind diagrams                                         |

Set them in `theme.css` like any token, or open `/__space/ui`: its **Fine-tune colours** has a Docs group, and Typography shows a docs page with every callout, so you see the change as you make it. **Save** writes them into `theme.css`.
