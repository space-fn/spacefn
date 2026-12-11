import { App, Middleware, Schedule } from "spacefn";

import * as Status from "#modules/status/status.ts";
import { manifest } from "#space/manifest.ts";

export default App.entry(manifest, {
	jobs: [Status.RecordJob],
	schedule: [Schedule.dailyAt("03:00").run(Status.nightly)],
	before: [Middleware.staticFiles()],
});
