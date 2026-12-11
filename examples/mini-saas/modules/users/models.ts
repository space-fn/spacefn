import { Schema } from "effect";
import { Crypt, Model } from "spacefn";

import { Main } from "#config/db.ts";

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
	{ table: "users", db: Main },
) {}

// `Auth.user` and the `user` of handlers and `access` policies are a User, and
// `ApiToken.can` and `ApiToken.issue` take only these abilities (the account page's Ability).
declare module "spacefn/ui" {
	interface Register {
		user: User;
		abilities: "issues:read" | "issues:write";
	}
}

/** A user's two-factor sign-in: on once `confirmedAt` is set. */
export class TwoFactor extends Model.Class<TwoFactor>("TwoFactor")(
	{
		id: Model.Id,
		userId: Schema.Number,
		// Encrypted with APP_KEY, bound to its column, and kept out of the JSON.
		secret: Crypt.encrypted(Schema.String, { context: "two_factors.secret", sensitive: true }),
		// A JSON array of Password.hash of each unused recovery code.
		recoveryCodes: Model.Sensitive(Schema.String),
		confirmedAt: Schema.NullOr(Schema.Number),
		// The last TOTP step used, so a code works once.
		lastStep: Schema.NullOr(Schema.Number),
	},
	{ table: "two_factors", db: Main },
) {}
