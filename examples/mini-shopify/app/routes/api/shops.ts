import { Effect } from "effect";
import { ApiToken, Endpoint } from "spacefn";
import { Forbidden } from "spacefn/errors";

import { PublicApi } from "#modules/shops/features.ts";
import { list } from "#modules/shops/shops.ts";

// GET /api/shops: every shop as JSON, for a client with an API token that may shops:read
// (space token:create), sent as Authorization: Bearer. A signed-in browser may too.
// Only for users the PublicApi Feature is on for.
export default Endpoint.get({ access: ApiToken.can("shops:read") }).handle(({ user }) =>
	Effect.gen(function* () {
		if (!(yield* PublicApi.active(user)))
			return yield* new Forbidden({ message: "The API isn't open to you yet" });
		return yield* list;
	}),
);
