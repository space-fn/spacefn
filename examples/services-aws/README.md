# services-aws

spacefn on the AWS Platform: one App as a Lambda Function behind its Function URL, with a Postgres database, an S3 bucket, a typed cache on DynamoDB and a daily EventBridge schedule. spacefn's tests type-check it, run its tests and build its Function; nothing here is deployed by the repo.

```sh
pnpm dev     # Vite on Node: AWS Apps run on the Node runtime locally
pnpm test    # pglite and in-memory Kv and buckets
pnpm build   # dist/lambda/app/: index.js, package.json and the client files
pnpm deploy  # with AWS credentials and DB_MAIN_URL set: builds, then alchemy deploy
```

- `infra/db.ts` declares Postgres at `DB_MAIN_URL` (Supabase, RDS, Neon or your own server).
- `infra/storage.ts` declares the `uploads` bucket; the Function's role may reach it because `infra/app.ts` lists it.
- `modules/notes/` caches the note list with `Cache.make` and keeps attachments in the bucket.
- `app/entry.ts` is the same file as on Cloudflare and Node, with a daily schedule.
