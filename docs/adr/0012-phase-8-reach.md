# Phase 8 settles Reach this way

Phase 8 of the v0.12.0 spec took spacefn past Cloudflare and one Node server: a Postgres dialect, the Node Platform on any host that runs a container, an AWS Lambda Platform, Bucket and typed Cache Resources, and real-time `refreshOn`. The spec left some choices open. This records how each went. MySQL, notifications and workflows stay for later.

## Postgres

- `Database.make` takes `dialect: "postgres"` with `driver: "postgres"` or `driver: "neon"`. The schema compiler emits `BIGSERIAL`, `BOOLEAN`, `TIMESTAMP(3) WITH TIME ZONE`, `JSONB` and `BYTEA`; a Model's `Boolean` is portable, a real boolean on Postgres and `0`/`1` on SQLite.
- `postgres` reads its URL from the `DB_<NAME>_URL` secret on every Platform, so Supabase, RDS or any server works. spacefn creates nothing for it.
- `neon` creates a Neon project with Alchemy (`NEON_API_KEY`). On Cloudflare the Worker reaches it through a Hyperdrive; on Node and AWS its URL is given as `DB_<NAME>_URL`.
- `.sql` query files are checked with SQLite's parser on every dialect, and their `?` placeholders become `$n` on Postgres. A query that only Postgres parses is refused; write it with the query builder instead. A Postgres parser is later work.
- Tests run Postgres in process on pglite, so they need no server.

## Node in Docker

The Node Platform already built an image that serves the App. Phase 8 adds no Platform code for Fly, Railway, Hetzner or Kubernetes: the Node deployment page says how to run that image on each, with the web, worker and scheduler as three Deployments on Kubernetes. A Platform per host would only wrap their CLIs.

## AWS

- Each App is one Lambda Function behind a Function URL. Vite bundles it into `dist/lambda/<app>/index.js` with everything it imports, no `node_modules`, and the client build in `client/` beside it when the App has one. `space deploy` builds AWS Apps before Alchemy deploys. `space dev` runs them on the Node runtime.
- A request, a queue batch or a scheduled task may run for 30 seconds. `Aws.make({ memorySize })` sizes the Functions; the default is 1024 MB.
- The client's address is `requestContext.http.sourceIp`.

### Resources

| Capability             | On AWS                                                                                                          |
| ---------------------- | --------------------------------------------------------------------------------------------------------------- |
| `Kv`                   | one DynamoDB table `KV` per Stack; an item is `{ k, v, exp }`, `exp` is its TTL, and a read checks `exp` too    |
| `RateLimiter`          | the same table: a fixed window is one item counted with an atomic `ADD`, expiring with the window               |
| `Blob`                 | one S3 bucket `BLOB` per Stack                                                                                  |
| `Bucket.make`          | an S3 bucket per Bucket Resource                                                                                |
| `Queue.make`           | an SQS queue named `<stack>-<stage>-<name>`; a body is v8-serialized, then base64; a delay is cut to 15 minutes |
| the entry's `jobs`     | an event source mapping with `ReportBatchItemFailures`; a Job's retry delay is `ChangeMessageVisibility`        |
| the entry's `schedule` | an EventBridge rule per cron, whose target's input is `{ spacefn: "schedule", cron }`                           |

- `awsCron` turns a cron into EventBridge's: the day of the week becomes 1–7 and `?` fills the day field that is left out. A cron that sets both a day of the month and a day of the week stops the deploy, since EventBridge can't take it.
- Least privilege ([ADR 0003](0003-apps-are-least-privilege-by-type.md)): the Function's role reaches only the Stack's table and Blob bucket and the buckets and queues its App lists in `uses`. It may consume only the queues whose Jobs its entry runs.

### Databases on Lambda

- `postgres` and `neon` connect with at most two connections per Function; the docs point to a pooler for many Functions at once.
- libSQL connects over HTTP: an AWS build aliases `@libsql/client` to `@libsql/client/web`, since the native client can't be bundled. The alias is top-level in the Vite config, because `resolve.alias` is not per environment.
- `d1` and `durable-object` are Cloudflare's and fail with `DB_DRIVER`.

### Live Queries

A Function URL sends a response whole, when the handler returns, so there is no stream to push to. On AWS the Bus publishes nothing and a watch yields nothing: a Query with `refreshOn` answers once, and the AWS page says so. A broker (IoT Core, API Gateway WebSockets) could carry it later.

## Bucket and Cache

- `Bucket.make("uploads")` is a Resource on a new `Bucket` Capability, opened by name; its binding is `BUCKET_UPLOADS`. It is an R2 bucket on Cloudflare, a folder on Node and an S3 bucket on AWS, and an App reaches it only when `uses` lists it.
- Cache is not a Resource: `Cache.key("shops", Schema.Array(Shop), { ttl })` is a typed entry on the Kv Capability, stored under `cache:<name>` through the schema's JSON codec. A name per argument is a template string. A Kv failure or a value that no longer decodes is a miss, so changing the schema needs no flush, and a failed write is logged: the cache never fails a read.

## Real-time `refreshOn`

- Dispatching an Event publishes on the Bus topic `event:<Tag>`. A Query with `refreshOn: [ProductSold]` streams its result and runs again on each such message.
- Each run checks `access` again, so a session that loses access stops getting results.
- The Bus is a Durable Object per topic on Cloudflare and the state database on Node, as before; AWS has none (see above).
