import { Effect } from "effect";
import { app, Auth, errorPage, Listen, resources, Schedule, staticFiles, telemetry } from "spacefn";
import { platform } from "spacefn/platform";

import { ShopCreated } from "#modules/shops/events.ts";
import { hostLayer } from "#modules/shops/host.ts";
import { NotifyAdmin } from "#modules/shops/jobs.ts";
import { ShopDatabases } from "#modules/shops/shops.ts";
import { SendPasswordReset, SendVerification } from "#modules/users/jobs.ts";
import { User } from "#modules/users/models.ts";
import { manifest } from "#space/manifest.ts";

export default app(manifest, {
	// In order: each can use the ones before it.
	services: [
		platform(manifest),
		// infra/app.ts's `uses`: the TURSO_ variables and database/platform. database/shop is
		// open: "manual": the schema of every shop's own database, which Shops opens per request.
		resources(manifest),
		// Who is signed in: a session cookie, and its row in database/platform's sessions table,
		// or an API token from Auth.token as Authorization: Bearer, in personal_access_tokens.
		Auth.session({ user: User, tokens: true }),
		// Where the shops' databases live: Turso with TURSO_API_TOKEN, else local files.
		hostLayer,
		// Each shop's ShopDb, by slug, for app/routes/s/[shop]/_middleware.ts.
		ShopDatabases.layer,
		telemetry(manifest.name),
	],
	// Run beside the server in a child process (SPACE_ROLE=jobs runs only them); in dev, in-process.
	jobs: [NotifyAdmin, SendVerification, SendPasswordReset],
	// Sessions past their timeouts would otherwise stay in the table.
	schedule: [Schedule.dailyAt("03:00").run(Auth.deleteExpiredSessions)],
	// A Job listener is queued; an Effect runs in the request that dispatched the Event.
	listen: [
		Listen.to(ShopCreated, [NotifyAdmin, ({ shop }) => Effect.log(`Shop ${shop.slug} opened`)]),
	],
	before: [staticFiles()],
	onError: errorPage,
});
