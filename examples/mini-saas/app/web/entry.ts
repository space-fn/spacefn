import { app, Auth, errorPage, resources, Schedule, staticFiles, telemetry } from "spacefn";
import { platform } from "spacefn/platform";

import { SendPasswordReset, SendVerification } from "#modules/users/jobs.ts";
import { User } from "#modules/users/models.ts";
import { manifest } from "#space/web/manifest.ts";

export default app(manifest, {
	services: [
		platform(manifest),
		resources(manifest),
		Auth.session({ user: User, tokens: true }),
		telemetry(manifest),
	],
	before: [staticFiles()],
	jobs: [SendVerification, SendPasswordReset],
	schedule: [Schedule.dailyAt("03:00").run(Auth.deleteExpiredSessions)],
	onError: errorPage,
});
