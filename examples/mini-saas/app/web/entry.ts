import { Effect } from "effect";
import { app, Auth, errorPage, Listen, resources, Schedule, staticFiles, telemetry } from "spacefn";
import { platform } from "spacefn/platform";

import { CommentAdded, IssueAssigned } from "#modules/issues/events.ts";
import { NotifyAssignee, PostWebhook, SendDigests } from "#modules/issues/jobs.ts";
import { SendPasswordReset, SendVerification } from "#modules/users/jobs.ts";
import { User } from "#modules/users/models.ts";
import { PlanChanged } from "#modules/workspaces/events.ts";
import { SendInvite, SendReceipt } from "#modules/workspaces/jobs.ts";
import { manifest } from "#space/web/manifest.ts";

export default app(manifest, {
	services: [
		platform(manifest),
		resources(manifest),
		// A session cookie for the browser, or an API token as Authorization: Bearer for /api/v1.
		Auth.session({ user: User, tokens: true }),
		telemetry(manifest),
	],
	before: [staticFiles()],
	// The admin App dispatches to these queues too; this App runs them.
	jobs: [
		SendVerification,
		SendPasswordReset,
		SendInvite,
		SendReceipt,
		NotifyAssignee,
		PostWebhook,
		SendDigests,
	],
	schedule: [
		Schedule.dailyAt("03:00").run(Auth.deleteExpiredSessions),
		Schedule.dailyAt("07:00").timezone("Europe/Berlin").dispatch(SendDigests, {}),
	],
	// A Job listener is queued; an Effect runs in the request that dispatched the Event.
	listen: [
		Listen.to(PlanChanged, [SendReceipt]),
		Listen.to(IssueAssigned, [NotifyAssignee]),
		Listen.to(CommentAdded, [({ comment }) => Effect.log(`Comment ${comment.id} added`)]),
	],
	onError: errorPage,
});
