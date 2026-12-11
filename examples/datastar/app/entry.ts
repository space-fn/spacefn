import { App, Middleware } from "spacefn";

import { manifest } from "#space/manifest.ts";

// The app: the file conventions (manifest) and what runs with them. It's yours to change;
// spacefn only provides the pieces. The same file runs on Cloudflare and on Bun. App.entry
// provides the Platform's services, the Resources config/ declares, and OTLP telemetry.
export default App.entry(manifest, {
	// Around every request, before app/routes/_middleware.ts. staticFiles serves the client
	// build on Bun; Cloudflare serves it as assets before the Worker runs.
	before: [Middleware.staticFiles()],
	// Effect HttpRouter layers beside the file routes, e.g. an HttpApi.
	routes: [],
	// What a failed request answers: an HTML page for browsers, JSON for the rest.
	onError: Middleware.errorPage,
});
