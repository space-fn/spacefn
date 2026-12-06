import { app, errorPage, resources, telemetry } from "spacefn";
import { platform } from "spacefn/platform";

import { manifest } from "#space/admin/manifest.ts";

export default app(manifest, {
	services: [platform(manifest), resources(manifest), telemetry(manifest)],
	onError: errorPage,
});
