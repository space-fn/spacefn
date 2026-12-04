# services-cloudflare

Every binding a Cloudflare deploy creates, in use: D1 (`database/main/`), KV, R2, a queue with its consumer, a cron and the rate limiter. spacefn's tests run it with `alchemy dev` and read what each binding holds from `/`.

```sh
pnpm dev     # alchemy dev: every binding, locally
```

`infra/` declares what exists (the env variables, the database, the queue and the schedule) and `infra/app.ts` lists what the App uses. `app/` only wires: the routes and `app/entry.ts`'s queue consumer and cron call `modules/status/` and `modules/files/`, and `lib/ui/layout.ts` is the HTML around the page.
