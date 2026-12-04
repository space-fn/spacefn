import { Effect } from "effect";
import { Endpoint } from "spacefn";

// GET /health answers JSON, for uptime checks.
export default Endpoint.get({ access: "anyone" }).handle(() => Effect.succeed({ ok: true }));
