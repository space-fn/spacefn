import { Event, Model } from "spacefn";

import { Shop } from "./models.ts";

/** A shop opened. Its listeners are in app/entry.ts's `listen`. */
export class ShopCreated extends Event.Class<ShopCreated>("ShopCreated")({
	shop: Model.ref(Shop),
}) {}
