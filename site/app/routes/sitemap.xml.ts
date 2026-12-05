import { Endpoint } from "spacefn";

import { sitemap } from "#modules/docs/docs.ts";

// GET /sitemap.xml: every page, for search engines.
export default Endpoint.get({ access: "anyone" }).handle(sitemap);
