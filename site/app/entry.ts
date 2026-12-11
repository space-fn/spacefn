import { App, Middleware } from "spacefn";

import { manifest } from "#space/manifest.ts";

// The site's app: no database or Jobs, only the env variables infra/app.ts lists.
// Cloudflare serves public/ (the reader's styles, script and search index) before the Worker runs.
export default App.entry(manifest, {
	before: [],
	routes: [],
	onError: Middleware.errorPage,
});
