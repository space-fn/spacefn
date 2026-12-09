// The docs website: spacefn's docs as a Docs site, served by a Worker.
import { App } from "spacefn";
import { Cloudflare } from "spacefn/cloudflare";
import { Stack } from "spacefn/infra";

import { SiteDocs } from "./docs.ts";

export const Web = App.make("web", { uses: [SiteDocs] });

export default Stack.make("spacefn-site", {
	// waf: spacefn.dev's custom firewall rules are this Stack's; add new ones here, not in the dashboard.
	platform: Cloudflare.make({ domain: "spacefn.dev", waf: true }),
	apps: [Web],
});
