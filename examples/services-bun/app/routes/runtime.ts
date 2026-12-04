import { Endpoint } from "spacefn";

import * as Status from "#modules/status/status.ts";

export default Endpoint.get({ access: "anyone" }).handle(() => Status.runtime);
