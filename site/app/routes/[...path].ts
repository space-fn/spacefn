import { Schema } from "effect";
import { Endpoint } from "spacefn";

import { page } from "#modules/docs/docs.ts";

// GET /guides/routes and every other docs page; anything else is a 404.
export default Endpoint.get({ access: "anyone", params: { path: Schema.String } }).handle(
	({ params }) => page(`/${params.path}`),
);
