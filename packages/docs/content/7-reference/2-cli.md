---
icon: terminal-2
---

# CLI

`space` comes with `spacefn`. Run it with `npx space <command>`, or through the app's scripts (`npm run dev`).

| Command                                                  | What it does                                                                                                                                                                |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `space dev [--port N]`                                   | Runs the app locally and regenerates `.space/` on every change. Cloudflare: workerd through Alchemy. Node: Vite inside Bun, with Jobs and the schedule in the same process. |
| `space build`                                            | `vite build` with `configs/vite.ts`, into `dist/` (Node). Cloudflare builds during `deploy`.                                                                                |
| `space deploy [--stage S] [--yes]`                       | `alchemy deploy infra/app.ts` for stage `S` (default `prod`). `--yes` skips the approval.                                                                                   |
| `space destroy [--stage S] [--yes]`                      | `alchemy destroy infra/app.ts`: deletes everything stage `S` deployed, its data included.                                                                                   |
| `space gen [--watch] [--prod]`                           | Writes `.space/` from `app/`, `database/` and `configs/`. `--prod` takes `.prod.ts` files instead of `.dev.ts`.                                                             |
| `space db status\|migrate\|seed [--db name] [--pretend]` | Migrations and seeds of libSQL databases; `migrate --pretend` prints the SQL. See [Database](../6-guides/5-database.md).                                                    |
| `space doctor`                                           | Checks Node, the config, `.space/`, the Platform's tools, `infra/app.ts` and scheduled tasks that shift with daylight saving, and says what to fix.                         |
| `space upgrade`                                          | Updates spacefn and what moves with it, then regenerates. See [Upgrading](#upgrading).                                                                                      |
| `space migrate`                                          | Rewrites the app's imports for what a release moved, such as pages to `spacefn/datastar`. `space upgrade` runs it.                                                          |
| `space docs [--port N]`                                  | Serves your `docs/` and spacefn's docs at `http://localhost:4321/`. `space dev` serves them too, at `/__space/docs/`. See [Writing docs](3-writing-docs.md).                |
| `space clean`                                            | Deletes generated files and builds. Keeps local data.                                                                                                                       |

## Upgrading

`space upgrade` reads the latest release from the registry, prints each change as `old → new`, and installs them at once with the app's package manager:

| Package                     | Moves to                                       |
| --------------------------- | ---------------------------------------------- |
| `spacefn`, `spacefn-docs`   | the latest release                             |
| `alchemy` and its providers | the exact version that release is built on     |
| `effect`, `vite`            | what that release needs, if the app's is older |
| everything else             | stays: the app's choice                        |

Then it runs the new release's `space migrate`, which rewrites imports for what moved, and `space gen`.

An exact version stays exact. If the install fails or you stop it, `package.json` and the lockfile are put back and installed again. A version it can't edit, such as `catalog:` or `workspace:`, stops it before anything changes. It needs `npm` to read the registry, whichever package manager the app uses.

> [!IMPORTANT]
> In spacefn 0.11.0, `space upgrade` updates only spacefn. From that version, upgrade with the latest one's instead: `npx spacefn@latest upgrade`.
>
> From 0.12, `Datastar` and `js` are in `spacefn/datastar`. If you upgrade by hand, run `npx space migrate`.

## Errors

Every command prints errors with a code, the file and a hint, for example:

```txt
[DB_UNDECLARED] database/main: database/main/ is not a database infra/ declares
  hint: Declare it: export const Main = Database.make("main") in infra/db.ts, and list it in the App's uses.
```
