import { Auth, Endpoint } from "spacefn";

import { list } from "#modules/shops/shops.ts";

// GET /api/shops: every shop as JSON, for a client with an API token that may shops:read
// (space token:create), sent as Authorization: Bearer. A signed-in browser may too.
export default Endpoint.get({ access: Auth.can("shops:read") }).handle(() => list);
