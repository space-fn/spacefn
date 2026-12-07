import { Endpoint } from "spacefn";

import * as Files from "#modules/files/files.ts";

export default Endpoint.get({ access: "anyone" }).handle(() => Files.roundTrip);
