---
icon: brand-docker
---

# Node

On the Node Platform, each App is a Docker image built from its source, run as a container with a volume for its data. The image runs the server with Bun; `spacefn/node/runtime` runs on Node too. `Node` from `spacefn/node`, in `infra/app.ts`, builds and runs it in your local Docker.

```ts [infra/app.ts]
import { Node } from "spacefn/node";

export default Stack.make("todo", { platform: Node.make({ port: 8080 }), apps: [Web] });
```

`Node` alone listens on host port 3000; in a Stack of several Apps, each takes the next port, in Stack order.

```sh
space deploy
```

## The processes

The app runs as three kinds of process: the **web** server, the **queue** consumers and the **crons**. By default the web process starts the other two as children and restarts one that crashes, so a slow or failing job never blocks or takes down a request. `SIGTERM` stops all three, and a queue process stopped mid-batch hands its messages back.

```mermaid
flowchart LR
  web["web: pages and routes"] --> queues["queues: consumers in entry.ts"]
  web --> crons["crons: jobs in entry.ts"]
  web --- state[("state database")]
  queues --- state
  crons --- state
```

They share a libSQL **state database** behind `Kv`, `Queue`, `Bus` and `RateLimiter`: a file in the data folder by default.

## The image

`configs/Dockerfile` installs the dependencies, runs `vite build` and keeps only `dist/`. Bun's downloads go in a [cache mount](https://docs.docker.com/build/cache/optimize/#use-cache-mounts), so a rebuild only downloads what changed, and the image doesn't carry them; that needs BuildKit, Docker's default builder since 23. `configs/Dockerfile.dockerignore` keeps local files, such as `.env` and `.space/data`, out of it. The container gets a volume on `/data`, for file databases, the state database and blobs, and restarts unless stopped.

## Variables

| Variable          | Default                              | What it does                                                      |
| ----------------- | ------------------------------------ | ----------------------------------------------------------------- |
| `PORT`, `HOST`    | `3000`, all                          | Where the web server listens                                      |
| `SPACE_DATA_DIR`  | `.space/data` (`/data` in the image) | Local databases, the state database, blobs                        |
| `SPACE_STATE_URL` | a file in the data dir               | The state database behind Kv, Queue, Bus and RateLimiter (libSQL) |
| `DB_<NAME>_URL`   | a file in the data dir               | A libSQL database: `libsql://`, `https://` or `file:`             |
| `SPACE_ROLE`      | unset: web, starting the others      | `web`, `queues` or `crons`: run one part per process              |

## On a server

The Node Platform deploys to the Docker that `space deploy` runs beside, so run it on the server itself. A Docker context over SSH isn't an option of `Node.make` yet. Put a reverse proxy, such as Caddy, in front of it for HTTPS.

The Stack keeps its deploy state in `.alchemy/`, on the machine that deployed. To deploy from CI or from more than one machine, pass `Stack.make` a shared store as `state`, such as `state()` from `@alchemy.run/cloudflare`; see [Infrastructure](3-infrastructure.md#state).

## More than one machine

Point `SPACE_STATE_URL` and the databases at a shared libSQL server (Turso or `sqld`), then run several `SPACE_ROLE=web` and `SPACE_ROLE=queues` processes, and exactly one `SPACE_ROLE=crons`. `Blob` is a local folder for now, so it needs a shared volume.

## Without Docker

```sh
space build
bun dist/server/index.js
```

runs the same thing, with the data in `.space/data` unless `SPACE_DATA_DIR` says otherwise.
