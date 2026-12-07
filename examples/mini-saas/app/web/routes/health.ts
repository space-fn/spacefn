import { Effect } from "effect";
import { Endpoint } from "spacefn";

// A plain JSON check for a load balancer; /up is spacefn's own.
export default Endpoint.get({ access: "anyone" }).handle(() => Effect.succeed({ ok: true }));
