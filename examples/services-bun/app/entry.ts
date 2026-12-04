import { app, cron, queue, resources, staticFiles, telemetry } from "spacefn";
import { platform } from "spacefn/platform";

import { Jobs, Nightly } from "#infra/queue.ts";
import * as Status from "#modules/status/status.ts";
import { manifest } from "#space/manifest.ts";

export default app(manifest, {
	services: [platform(manifest), resources(manifest), telemetry(manifest.name)],
	queues: [queue(Jobs, { body: Status.Job, handler: Status.runJob })],
	crons: [cron(Nightly, Status.nightly)],
	before: [staticFiles()],
});
