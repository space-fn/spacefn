import { app, errorPage, resources, staticFiles, telemetry } from "spacefn";
import { platform } from "spacefn/platform";

import { manifest } from "#space/manifest.ts";

// The app: the file conventions (manifest) and what runs with them. It's yours to change;
// spacefn only provides the pieces. The same file runs on Cloudflare and on Node.
export default app(manifest, {
	// In order: each can use the ones before it, and routes, pages, Jobs and scheduled tasks use them all.
	services: [
		// This Platform's Kv, Blob, Queue, Bus, RateLimiter, HttpClient and database connections.
		platform(manifest),
		// What infra/app.ts lists in this App's `uses`: env variables and databases, migrated as
		// Database.make says.
		resources(manifest),
		// Traces, logs and metrics over OTLP, once OTEL_EXPORTER_OTLP_ENDPOINT is set.
		telemetry(manifest.name),
	],
	// Around every request, before app/routes/_middleware.ts. staticFiles() serves the client
	// build on Node; Cloudflare serves it as assets before the Worker runs.
	before: [staticFiles()],
	// Effect HttpRouter layers beside the file routes, e.g. an HttpApi.
	routes: [],
	// What a failed request answers: an HTML page for browsers, JSON for the rest.
	onError: errorPage,
});
