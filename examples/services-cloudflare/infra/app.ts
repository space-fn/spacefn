// The app's infrastructure: a plain Alchemy stack. `space deploy` runs `alchemy deploy infra/app.ts`.
import * as CF from "@alchemy.run/cloudflare";
import { App } from "spacefn";
import { Cloudflare } from "spacefn/cloudflare";
import { Stack } from "spacefn/infra";

import { Main } from "./db.ts";
import { ApiKey, Greeting } from "./env.ts";
import { Jobs } from "./queue.ts";

export const Services = App.make("services", {
	uses: [Greeting, ApiKey, Main, Jobs],
	// A raw Alchemy resource spacefn has no Resource for, bound to the Worker as AUDIT:
	// code reads it with `const { AUDIT } = yield* CloudflareEnv`.
	bind: { AUDIT: CF.KV.Namespace("AUDIT") },
});

export default Stack.make("services-cloudflare", { platform: Cloudflare, apps: [Services] });
