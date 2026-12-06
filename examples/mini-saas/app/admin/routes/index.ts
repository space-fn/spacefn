import { Effect } from "effect";
import { Endpoint } from "spacefn";

export default Endpoint.get({ access: "anyone" }).handle(() => Effect.succeed("admin"));
