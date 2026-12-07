# spacefn-site

spacefn's docs as a website, built with spacefn itself.

`scripts/prerender.ts` renders `packages/docs/content` with spacefn-docs' `renderSite` into `modules/docs/pages.gen.js`, and writes `app/public/`: the reader's styles, script and search index, and the icons from `docs/brand/`. Endpoints in `app/routes/` serve the pages with their canonical URL and description, `/sitemap.xml` and `/robots.txt`.

```sh
pnpm dev      # prerender, then space dev
pnpm deploy   # prerender, then deploy the Worker
```

`SITE_URL` (default `https://spacefn.dev`) is the site's URL in canonical links, the sitemap and robots.txt. Add the custom domain to the Worker in Cloudflare's dashboard.
