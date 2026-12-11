import { Schema } from "effect";
import { Model } from "spacefn";

import { PlatformDb } from "#config/db.ts";

/** Someone who can sign in. `Auth.session({ user: User })` in app/entry.ts reads them. */
export class User extends Model.Class<User>("User")(
	{
		id: Model.Id,
		email: Schema.String,
		name: Schema.String,
		// The Password.hash of their password; never sent to the browser.
		password: Model.Sensitive(Schema.String),
		// Epoch ms, once they followed the link in the verification mail.
		email_verified_at: Schema.NullOr(Schema.Number),
		// Their Roles, as Role.has checks them: a JSON array, `[]` for most users.
		roles: Model.JsonFromString(Schema.Array(Schema.String)),
	},
	{ table: "users", db: PlatformDb },
) {}

// `Auth.user` and the `user` of handlers, `access` Checks and Policy rules are a User,
// and `roles` are the Roles that Role.has may name.
declare module "spacefn/ui" {
	interface Register {
		user: User;
		roles: "admin";
	}
}
