import { app, resources, Schedule, staticFiles, telemetry } from "spacefn";
import { platform } from "spacefn/platform";

import * as Status from "#modules/status/status.ts";
import { manifest } from "#space/manifest.ts";

export default app(manifest, {
	services: [platform(manifest), resources(manifest), telemetry(manifest.name)],
	jobs: [Status.RecordJob],
	schedule: [Schedule.dailyAt("03:00").run(Status.nightly)],
	before: [staticFiles()],
});
