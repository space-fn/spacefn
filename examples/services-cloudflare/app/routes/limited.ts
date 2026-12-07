import { Effect } from "effect";
import { Endpoint, rateLimit } from "spacefn";

// Two requests a minute, then 429.
export default Endpoint.get({ access: "anyone" }).handle(() =>
	Effect.as(rateLimit("limited", { limit: 2, window: "1 minute" }), "ok"),
);
