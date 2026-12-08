import { Effect } from "effect";
import { Endpoint, RateLimit } from "spacefn";

const Limited = RateLimit.make("limited", { limit: 2, window: "1 minute" });

// Two requests a minute per client, then 429.
export default Endpoint.get({ access: "anyone" }).handle(() => Effect.as(Limited.hit(), "ok"));
