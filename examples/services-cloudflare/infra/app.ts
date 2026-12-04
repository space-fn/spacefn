// The app's infrastructure: a plain Alchemy stack. `space deploy` runs `alchemy deploy infra/app.ts`.
import { App } from "spacefn";
import { Cloudflare } from "spacefn/cloudflare";
import { Stack } from "spacefn/infra";

import { Main } from "./db.ts";
import { ApiKey, Greeting } from "./env.ts";
import { Jobs } from "./queue.ts";

export const Services = App.make("services", { uses: [Greeting, ApiKey, Main, Jobs] });

export default Stack.make("services-cloudflare", { platform: Cloudflare, apps: [Services] });
