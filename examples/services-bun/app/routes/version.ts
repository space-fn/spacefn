import { Effect } from "effect";
import { Endpoint } from "spacefn";

// The dev test edits this text, to see the edit served on the next request.
export default Endpoint.get({ access: "anyone" }).handle(() => Effect.succeed("v1"));
