# services-bun

spacefn's services on Bun: KV, a queue with its consumer, a cron, `app/public/` and the client build. spacefn's tests run it with `space dev`, build it, serve it and run its console commands.

```sh
pnpm dev                    # Vite, with the queue and cron in-process
pnpm build && pnpm start    # space serve runs dist/server/index.js
```

`config/` declares the queue. `app/` only wires: the routes and `app/entry.ts`'s queue consumer and cron call `modules/status/`, and `lib/ui/` has the layout and base styles.
