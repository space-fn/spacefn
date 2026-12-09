# Plan: Docs sites

## Context

Let any App serve a folder of Markdown as a **Docs site** (see GLOSSARY.md: Docs site, Prose, Theme) with the reader spacefn.dev uses, and let Pages import `.md` files. Decisions are in ADR 0035. In short:

- `Docs.make(name, { dir, ...options })` in `infra/`, listed in the App's `uses` (which picks the Theme). A route file mounts it: `app/routes/docs/[[...path]].ts` → `export default Handbook.route`; the URL comes from the file path.
- The router gains optional catch-alls `[[...path]].ts`, matching the folder's own path too.
- `space gen` / `space build` render Docs sites into `.space/`; `space dev` re-renders on change. spacefn-docs stays a dev dependency (no Shiki in Workers).
- `import about from "./about.md"` through spacefn's Vite plugin gives `{ html, toc, frontmatter, title }`.
- The reader reads the Kit's tokens from the App's `theme.css`, inlined while building; docs-only `--docs-*` tokens (alerts, diagram palette) are optional, derived from Kit tokens by `color-mix`. `/__space/ui`'s editor gains a Docs group and a reader preview.
- The reader's content styles become the Kit's **Prose**, shared by Docs sites and `.md` imports.
- Mermaid and the icons are served under `<base>/_/`, not from jsDelivr.
- Always served: pages, `.md` versions, `search.json`, assets. Opt-in: `sitemap: true`, `llms: true`, `edit: (file) => url`. `robots.txt` stays the App's.
- No request-time Markdown rendering in v1.
- spacefn.dev moves onto `Docs.make`; the dev reader at `/__space/docs` stays as it is.

Constraints: no free-form string keys in public APIs (ADR 0029); declarations follow ADR 0032; run `pnpm check` and `pnpm test`; small conventional commits.

## Waves

### Wave 1 (parallel)

1. **Optional catch-all routes**: `packages/spacefn/src/codegen/route-path.ts`, its router registration, tests → `app/routes/docs/[[...path]].ts` matches `/docs` and `/docs/a/b`; `[[...path]].ts` at the root matches `/` too. Status: done (e47fde6b)
2. **Docs site renderer API**: `packages/docs/src/{site,layout,index}.ts`, `packages/docs/assets/reader.js` (asset URLs only), tests → `renderSite` takes `{ base, theme (CSS text), sitemap, llms, edit }` and returns one serializable bundle (pages, `.md` versions, search, `sitemap.xml`, `llms.txt`, assets) with Mermaid and the used icons under `<base>/_/`. Status: done (76e17185; Mermaid is `@mermaid-js/tiny`: no mindmap/architecture diagrams)

### Wave 2 (parallel)

3. **Docs.make + codegen + `.route`**: new `packages/spacefn/src/docs.ts`, `infra/load-infra.ts`, codegen; not `infra/vite.ts` → an example App serves a Docs site in `space dev` and after `space build`, on Cloudflare and Bun, with tests; the App's `theme.css` inlined. Status: done (36411770, ed93136e, c2397a41, f8e05514; touched `infra/vite.ts` after all, for the static assets; checked on Bun's build, Cloudflare and `space dev` checked in step 7)
4. **`.md` imports**: `packages/spacefn/src/infra/vite.ts`, a `*.md` module type → typed `{ html, toc, frontmatter, title }` in dev (hot reload) and build, with tests. Status: done (c035f549, merged cd54fbee)
5. **Prose + Theme tokens**: `packages/spacefn/src/kit/components/typography/*`, `kit.css`, `packages/docs/assets/reader.css` → reader content styles become the Kit's Prose; `reader.css` reads Kit tokens with derived `--docs-*`; same look on the default Theme. Status: done (d937868a, adc0c897, merged 065ea28f; the class is now `prose`)

### Wave 3 (parallel)

6. **Theme editor**: `packages/spacefn/src/kit/showcase/{editor,tokens,page}.ts` → `/__space/ui` has a Docs token group and a reader preview; Save writes `--docs-*` into `theme.css`. Status: done (4aa998af)
7. **spacefn.dev on Docs.make**: `site/infra`, `site/app/routes`, `site/package.json`; delete `site/scripts/prerender.ts` and `site/modules/docs` → pages, `.md`, OG/head, logo, sitemap and robots unchanged. Status: done (339b9ac4; with f620ccd1 for the canonical link and social card, 58151f93 for the Cloudflare assets)
8. **User docs**: `packages/docs/content/` → a Docs sites guide, `.md` imports, Prose and theming, each with an example. Status: done (see the docs commits after bd18c91a; also 37b94e2c, so `space dev` renders a site again when a page changes)

### Wave 4

9. **Final check**: `pnpm check`, `pnpm test`, site build and `space dev` in the browser (light/dark, diagrams, fullscreen viewer, search, `.md`, opt-in sitemap/llms, editor's Docs group), the example App on Bun. Status: done (pnpm check and pnpm test green; site checked in the browser: guide in light/dark, diagrams, .md, sitemap, llms.txt, search, editor's Docs group)

Landing: merge

## Landing

Merged into main as 5f05480b. Nothing deferred.
