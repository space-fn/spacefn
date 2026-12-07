import { app, errorPage, resources } from "spacefn";
import { platform } from "spacefn/platform";

import { manifest } from "#space/manifest.ts";

// The site's app: no database, Jobs or telemetry, only the env variables infra/app.ts lists.
// Cloudflare serves public/ (the reader's styles, script and search index) before the Worker runs.
export default app(manifest, {
	services: [platform(manifest), resources(manifest)],
	before: [],
	routes: [],
	onError: errorPage,
});
