import { Effect, Schema } from "effect";
import { ApiToken, Console } from "spacefn";

import { Shops } from "#infra/app.ts";
import { User } from "#modules/users/models.ts";

// space token:create --email ada@example.com: an API token for GET /api/shops, printed once.
export default Console.command({
	description: "Issue an API token that may read the shops",
	app: Shops,
	args: Schema.Struct({ email: Schema.String, name: Schema.optional(Schema.String) }),
	run: ({ email, name = "cli" }) =>
		Effect.gen(function* () {
			const user = yield* User.query().where(User.columns.email.eq(email)).firstOrFail();
			const token = yield* ApiToken.issue({ user, abilities: ["shops:read"], name });
			yield* Effect.log(`Authorization: Bearer ${token}`);
		}),
});
