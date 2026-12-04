import { Schema } from "effect";
import { Model } from "spacefn";

import PlatformDb from "#space/db/platform.ts";

/** A shop, in the platform's database: its address, and where its own database is. */
export class Shop extends Model.Class<Shop>("Shop")(
	{
		slug: Schema.String,
		name: Schema.String,
		// libsql://... on Turso, file:... locally.
		url: Schema.String,
	},
	{ table: "shops", db: PlatformDb, primaryKey: "slug" },
) {}

// What an API token from Auth.token may do, as Auth.can("shops:read") checks it.
declare module "spacefn/ui" {
	interface Register {
		abilities: "shops:read";
	}
}
