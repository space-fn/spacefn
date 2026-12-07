import { Schema } from "effect";
import { Model } from "spacefn";

import Db from "#space/db/platform.ts";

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
	},
	{ table: "users", db: Db },
) {}

// `Auth.user` and the `user` of handlers and `access` policies are a User.
declare module "spacefn/ui" {
	interface Register {
		user: User;
	}
}
