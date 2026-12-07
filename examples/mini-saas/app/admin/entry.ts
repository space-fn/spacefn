import { app, errorPage, Listen, resources, telemetry } from "spacefn";
import { platform } from "spacefn/platform";

import { PlanChanged } from "#modules/workspaces/events.ts";
import { SendReceipt } from "#modules/workspaces/jobs.ts";
import { manifest } from "#space/admin/manifest.ts";

export default app(manifest, {
	services: [platform(manifest), resources(manifest), telemetry(manifest)],
	// A plan change here queues the owner's receipt; the web App runs the Emails queue.
	listen: [Listen.to(PlanChanged, [SendReceipt])],
	onError: errorPage,
});
