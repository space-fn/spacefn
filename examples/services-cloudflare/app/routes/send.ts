import { Effect } from "effect";
import { Endpoint } from "spacefn";

import * as Status from "#modules/status/status.ts";

export default Endpoint.post({ access: "anyone" }).handle(() =>
	Effect.as(Status.sendJob("workerd"), { queued: true }),
);
