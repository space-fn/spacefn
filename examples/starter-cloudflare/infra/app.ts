// The app's Stack: its Apps, the Platform they run on, and what each uses.
// `space dev` and `space deploy` run it with Alchemy; each App is a Cloudflare Worker, with D1, KV and R2.
import { App } from "spacefn";
import { Cloudflare, Stack } from "spacefn/cloudflare";

import { Main } from "../config/db.ts";
import { Greeting } from "../config/env.ts";
import { Dashboard } from "../config/observe.ts";

// An App gets only what it lists: a Resource its code reads but `uses` leaves out is a type error.
export const Web = App.make("web", { uses: [Greeting, Main, Dashboard] });

export default Stack.make("starter-cloudflare", { platform: Cloudflare, apps: [Web, Dashboard] });
