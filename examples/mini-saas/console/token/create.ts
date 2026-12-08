import { Effect, Schema } from "effect";
import { ApiToken, Console } from "spacefn";

import { Web } from "#infra/app.ts";
import { User } from "#modules/users/models.ts";

// space token:create --email ada@example.com [--write]: an API token for /api/v1, printed
// once. It may read issues, and change them with --write. The account page makes them too.
export default Console.command({
	description: "Issue an API token for /api/v1",
	app: Web,
	args: Schema.Struct({
		email: Schema.String,
		name: Schema.optional(Schema.String),
		write: Schema.Boolean,
	}),
	run: ({ email, name = "cli", write }) =>
		Effect.gen(function* () {
			const user = yield* User.query()
				.where(User.email.eq(email.trim().toLowerCase()))
				.firstOrFail();
			const abilities = write
				? (["issues:read", "issues:write"] as const)
				: (["issues:read"] as const);
			const token = yield* ApiToken.issue({ user, abilities: [...abilities], name });
			yield* Effect.log(`Authorization: Bearer ${token}`);
		}),
});
