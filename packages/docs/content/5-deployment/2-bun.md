---
icon: brand-docker
---

# Bun

Pick the Bun Platform to run your app on a server you control, such as a VPS, instead of a cloud's own runtime. Each App becomes a Docker image built from its source, run as a container with a volume for its data. The image runs the server with Bun, its only runtime.

`Bun` from `spacefn/bun`, in `infra/app.ts`, builds and runs it in the Docker on the machine that deploys:

```ts [infra/app.ts]
import { App } from "spacefn";
import { Stack } from "spacefn/infra";
import { Bun } from "spacefn/bun";

import { Main } from "./db.ts";

export const Web = App.make("web", { uses: [Main] });

export default Stack.make("todo", { platform: Bun, apps: [Web] });
```

```bash
space deploy
```

The app is then on `http://localhost:3000`, ready for a reverse proxy in front of it, such as the one [`domains`](#https) runs.

## Options

`Bun.make` changes where the container listens and what it may do:

```ts [infra/app.ts]
export default Stack.make("todo", {
	platform: Bun.make({ port: 8080, memory: "512 MB" }),
	apps: [Web],
});
```

| Option     | Default        | What it does                                                                              |
| ---------- | -------------- | ----------------------------------------------------------------------------------------- |
| `port`     | `3000`         | The host port of the first App; in a Stack of several Apps, each takes the next, in order |
| `host`     | `"127.0.0.1"`  | The host address the port is published on                                                 |
| `memory`   | no limit       | The most memory a container may use, such as `"512 MB"` or `"2 GB"`                       |
| `writable` | `false`        | `true` lets the App write to its own files, not only to `/data` and `/tmp`                |
| `context`  | the active one | The Docker to deploy to: `"ssh://user@host"`, or a context name from `docker context ls`  |
| `platform` | the host's     | The CPU the images are built for: `"linux/amd64"` or `"linux/arm64"`                      |
| `domains`  | none           | Serves the Apps over HTTPS, in Stack order, through Caddy; see [HTTPS](#https)            |

Why `127.0.0.1`? So only the server itself reaches the app, through the reverse proxy. Docker's published ports go around a host firewall such as `ufw`, so `host: "0.0.0.0"` puts the app on the network whatever the firewall says; use it only when the proxy is on another machine.

The container runs with no Linux capabilities, can't gain privileges, and has a read-only file system: an App writes to `/data`, the volume its databases and blobs are in, and to `/tmp`, which is in memory and empty after a restart.

## The processes

The app runs as three kinds of process: the **web** server, the **jobs** and the **schedule**. By default the web process starts the other two as children and restarts one that crashes, so a slow or failing Job never blocks or takes down a request. `SIGTERM` stops all three, and a jobs process stopped mid-batch hands its messages back.

```mermaid
flowchart LR
  web["web: pages and routes"] --> jobs["jobs: the entry's jobs"]
  web --> schedule["schedule: the entry's schedule"]
  web --- state[("state database")]
  jobs --- state
  schedule --- state
```

They share a libSQL **state database** behind `Kv`, `Queue`, `Bus` and `RateLimiter`: a file in the data folder by default.

## The image

`configs/Dockerfile` installs the dependencies, runs `vite build` and keeps only `dist/`. With a `bun.lock` in the App's folder the install is frozen: it takes exactly the versions the lockfile names, and fails when `package.json` asks for something else. Commit the lockfile (`bun install` writes it) so the image gets the versions you tested. Bun's downloads go in a [cache mount](https://docs.docker.com/build/cache/optimize/#use-cache-mounts), so a rebuild only downloads what changed, and the image doesn't carry them; that needs BuildKit, Docker's default builder since 23. `configs/Dockerfile.dockerignore` keeps local files, such as `.env` and `.space/data`, out of it. The container gets a volume on `/data`, for file databases, the state database and blobs, and restarts unless stopped. The image is tagged per stage, so a `staging` deploy doesn't replace the image `prod` runs.

A deploy replaces the container, then waits up to 90 seconds for the new one to pass its health check. When it doesn't, the deploy fails and says so (`docker logs <container>` has the reason). The old container is already gone by then, so the app is down until a deploy that works: deploy the last commit that did, or fix it and deploy again. The volume and its data are untouched either way.

## Variables

| Variable          | Default                              | What it does                                                      |
| ----------------- | ------------------------------------ | ----------------------------------------------------------------- |
| `PORT`, `HOST`    | `3000`, all                          | Where the web server listens                                      |
| `SPACE_DATA_DIR`  | `.space/data` (`/data` in the image) | Local databases, the state database, blobs                        |
| `SPACE_STATE_URL` | a file in the data dir               | The state database behind Kv, Queue, Bus and RateLimiter (libSQL) |
| `DB_<NAME>_URL`   | a file in the data dir               | libSQL (`libsql://`, `https://`, `file:`) or `postgres://`        |
| `SPACE_ROLE`      | unset: web, starting the others      | `web`, `jobs` or `schedule`: run one part per process             |

## On a server

By default the Bun Platform deploys to the Docker that `space deploy` runs beside. Give it a `context` to deploy to another machine instead: the images are built there, and the containers run there.

```ts [infra/app.ts]
export default Stack.make("todo", {
	platform: Bun.make({ context: "ssh://pi@raspberrypi.local", platform: "linux/arm64" }),
	apps: [Web],
});
```

That deploys to a Raspberry Pi in a home lab over SSH, as `pi`. The Pi needs Docker, and `ssh pi@raspberrypi.local` has to log in without a password prompt (an SSH key), since Docker runs `ssh` itself. Building on the Pi makes an arm64 image already; `platform` says so explicitly, and builds for it under emulation when the Docker you deploy to runs on another CPU. A context name, such as `context: "homelab"` from `docker context create homelab --docker host=ssh://pi@raspberrypi.local`, works too.

The ports are published on the Pi's `127.0.0.1`, so the deploy reports `http://localhost:3000`, as seen from the Pi. Give it [`domains`](#https) for HTTPS, or publish the ports on the network with `host: "0.0.0.0"`, and the deploy reports `http://raspberrypi.local:3000`.

## HTTPS

`domains` puts Caddy in front of the Apps, one domain per App in Stack order:

```ts [infra/app.ts]
export default Stack.make("todo", {
	platform: Bun.make({ domains: ["todo.example.com"] }),
	apps: [Web],
});
```

The deploy runs one Caddy container for the Stack, on the host's network: it takes ports 80 and 443, gets each domain a certificate from Let's Encrypt, renews it, and proxies the domain to its App's port on `127.0.0.1`, which stays closed to the network. The deploy then reports `https://todo.example.com`. Before the first deploy, point each domain's DNS at the machine and open ports 80 and 443 in its firewall. The certificates live in a volume, so a deploy doesn't ask for new ones. Behind Caddy, set the [entry](../6-guides/1-entry.md)'s `trustProxy` to `1` so the rate limits see each visitor's address.

Caddy needs the machine to be reachable from the internet on those ports, and host networking needs Linux. At home, behind a router, forward 80 and 443 to the machine, or leave `domains` out and use a tunnel, such as Cloudflare Tunnel, which brings its own HTTPS. With a proxy of your own, leave `domains` out too.

The Stack keeps its deploy state in `.alchemy/`, on the machine that deployed. To deploy from CI or from more than one machine, pass `Stack.make` a shared store as `state`, such as `state()` from `@alchemy.run/cloudflare`; see [Infrastructure](4-infrastructure.md#state).

## Other hosts

`configs/Dockerfile` is a plain image: it builds the app from its source, listens on `PORT` (3000) and keeps its data in `/data`. Any host that runs a Dockerfile runs it, without `space deploy`; give it a volume on `/data`, or put every database, the state and the blobs elsewhere (below). Set the App's variables in the host's settings, as `.env.prod` isn't in the image.

| Host                | How                                                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Fly.io              | `fly launch --dockerfile configs/Dockerfile`, then `fly volumes create data` and a `[mounts]` section with `destination = "/data"` in `fly.toml` |
| Railway             | set `RAILWAY_DOCKERFILE_PATH=configs/Dockerfile` on the service, and add a volume mounted at `/data`                                             |
| Hetzner, any server | `space deploy` on the server, or `docker build -f configs/Dockerfile -t app .` and `docker run -v data:/data -p 3000:3000 app`                   |
| Kubernetes          | push the image to a registry, and run it as below                                                                                                |

```bash
docker build -f configs/Dockerfile -t registry.example.com/todo:1 .
docker push registry.example.com/todo:1
```

One container is one machine: the state database and file databases are in its volume, so run one replica of it. To run more, see below.

## More than one machine

Point `SPACE_STATE_URL` at a shared libSQL server (Turso or `sqld`) and the databases at it or at Postgres, then run several `SPACE_ROLE=web` and `SPACE_ROLE=jobs` processes, and exactly one `SPACE_ROLE=schedule`. `Blob` and buckets are local folders for now, so they need a shared volume.

On Kubernetes that is three Deployments of the same image, differing only in `SPACE_ROLE`: `web` behind a Service with as many replicas as you like, `jobs` with as many, and `schedule` with `replicas: 1` and the `Recreate` strategy, so two never run at once.

## Without Docker

```bash
space build
bun install --cwd dist/server
bun dist/server/index.js
```

runs the same thing, with the data in `.space/data` unless `SPACE_DATA_DIR` says otherwise. The install is for the packages with native code (`@libsql/client`), which the bundle leaves out and `dist/server/package.json` names; the image does the same.

Bun runs it too, on `node:http` in place of `Bun.serve`, with the same security headers, static files, body limits, streaming and draining. It doesn't load `.env` by itself as Bun does, so name it:

```bash
npm install --prefix dist/server
node --env-file-if-exists=.env dist/server/index.js
```
