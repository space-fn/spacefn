import { Endpoint } from "spacefn";

import { robots } from "#modules/docs/docs.ts";

// GET /robots.txt: crawl everything, starting from the sitemap.
export default Endpoint.get({ access: "anyone" }).handle(robots);
