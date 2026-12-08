import { Schema } from "effect";
import { Crypt, Model } from "spacefn";

import PlatformDb from "#space/db/platform.ts";

/** A shop, in the platform's database: its address, and where its own database is. */
export class Shop extends Model.Class<Shop>("Shop")(
	{
		slug: Schema.String,
		name: Schema.String,
		// libsql://... on Turso, file:... locally; encrypted with APP_KEY, as it can carry a token.
		url: Crypt.encrypted(Schema.String),
	},
	{ table: "shops", db: PlatformDb, primaryKey: "slug" },
) {}

// What an API token from ApiToken.issue may do, as ApiToken.can("shops:read") checks it.
declare module "spacefn/ui" {
	interface Register {
		abilities: "shops:read";
	}
}
