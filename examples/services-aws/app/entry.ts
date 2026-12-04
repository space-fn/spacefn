import { app, resources, Schedule, staticFiles, telemetry } from "spacefn";
import { platform } from "spacefn/platform";

import * as Notes from "#modules/notes/notes.ts";
import { manifest } from "#space/manifest.ts";

// The same entry as on Cloudflare and Node. On AWS, platform() gives Kv and RateLimiter on
// DynamoDB, Blob and buckets on S3, queues on SQS; the schedule runs from EventBridge.
export default app(manifest, {
	services: [platform(manifest), resources(manifest), telemetry(manifest.name)],
	schedule: [Schedule.dailyAt("07:00").run(Notes.morning)],
	before: [staticFiles()],
});
