# spacefn-site

spacefn's docs as a website, built with spacefn itself.

`infra/docs.ts` declares `packages/docs/content` as a Docs site, and `app/routes/[[...path]].ts` serves it at `/`: each page with its canonical URL, description and social card, its `.md`, the search index, `sitemap.xml` and `llms.txt`. `space gen` renders it with spacefn-docs, a dev dependency. `app/public/` holds the icons, copied from `docs/brand/`.

```sh
pnpm dev      # space dev
pnpm deploy   # deploy the Worker
```

Canonical links, the sitemap and robots.txt use the URL the site is served at. Add the custom domain to the Worker in Cloudflare's dashboard.
