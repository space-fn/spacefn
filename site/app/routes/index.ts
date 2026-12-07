import { Endpoint } from "spacefn";

import { page } from "#modules/docs/docs.ts";

// GET /: the docs' introduction.
export default Endpoint.get({ access: "anyone" }).handle(() => page("/"));
