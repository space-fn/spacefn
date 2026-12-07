# services-bun

spacefn's services on the Node Platform, run by Bun: KV, a queue with its consumer, a cron, `app/public/` and the client build, deployed to a Docker container. spacefn's tests run it with `space dev`, build it, and deploy it to local Docker on port 4890.

```sh
pnpm dev                    # Vite, with the queue and cron in-process
pnpm build && pnpm deploy   # the image takes dist/; see configs/Dockerfile
```

`infra/` declares the queue and the schedule, and `infra/app.ts` the App that uses them. `app/` only wires: the routes and `app/entry.ts`'s queue consumer and cron call `modules/status/`, and `lib/ui/` has the layout and base styles.
