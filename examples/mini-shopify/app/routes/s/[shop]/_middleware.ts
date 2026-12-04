import { middleware } from "spacefn";

import * as Shops from "#modules/shops/shops.ts";

// A shop that isn't there is a 404, before its page renders.
export default middleware(Shops.requireShop);
