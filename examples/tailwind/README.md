# tailwind

[Tailwind CSS](https://tailwindcss.com) v4 on a spacefn app (Node, run by Bun): a team directory with a search that updates as you type, as an Effect UI page.

```sh
pnpm dev
pnpm test
pnpm build
```

What it shows:

- **The plugin** is Tailwind's own, beside spacefn's in `configs/vite.ts`. Tailwind finds the classes in every file that isn't gitignored, so `app/`, `modules/` and `lib/` all count, and `.space/` doesn't.
- **Design tokens** are Tailwind's `@theme` in `lib/ui/theme.css`: `--color-brand-600` gives `bg-brand-600`, `text-brand-600`, ... `app/assets/site.css` is the entry that imports it; every Effect UI page loads it.
- **Components** in `lib/ui/components.ts` (`card`, `badge`) are view functions that take the page's `h`, with the classes written out in full, so Tailwind sees them. The page at `app/routes/index.ts` uses them.
- **The search** is a query: `modules/team/api.ts` declares `SearchMembers`, and the page's `members` query passes it the model's `query` with a 200 ms `debounce`. The browser runs it over RPC; the last list stays up until the new one comes.
- **The body's classes** come from `app/head.ts`, with `HtmlHead.bodyClass`.
