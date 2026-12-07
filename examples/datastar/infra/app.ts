// The app's Stack. `space dev` and `space deploy` run it with Alchemy.
import { App } from "spacefn";
import { Cloudflare } from "spacefn/cloudflare";
import { Stack } from "spacefn/infra";

import { Main } from "./db.ts";
import { Question } from "./env.ts";

export const Poll = App.make("poll", { uses: [Question, Main] });

export default Stack.make("datastar", { platform: Cloudflare, apps: [Poll] });
