// The docs website: spacefn's docs, prerendered by scripts/prerender.ts and served by a Worker.
import { App } from "spacefn";
import { Cloudflare } from "spacefn/cloudflare";
import { Stack } from "spacefn/infra";

import { SiteUrl } from "./env.ts";

export const Web = App.make("web", { uses: [SiteUrl] });

export default Stack.make("spacefn-site", {
	platform: Cloudflare.with({ domain: "spacefn.dev" }),
	apps: [Web],
});
