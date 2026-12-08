import { Migration } from "spacefn";

// The users, their sessions for Auth.session and their API tokens for ApiToken.issue: a session
// or token row is the SHA-256 of its token.
export default Migration.make((schema) =>
	schema
		.create("users", (t) => {
			t.id();
			t.string("email").unique();
			t.string("name");
			t.string("password");
			t.bigInteger("email_verified_at").nullable();
			// A JSON array of the user's Roles, as Role.has checks them.
			t.json("roles").default("[]");
		})
		.create("sessions", (t) => {
			t.string("id", 64).primary();
			t.foreignId("user_id").constrained().cascadeOnDelete();
			t.bigInteger("expires_at");
			t.bigInteger("last_seen_at").index();
		})
		.create("personal_access_tokens", (t) => {
			t.string("id", 64).primary();
			t.foreignId("user_id").constrained().cascadeOnDelete();
			t.string("name");
			// A JSON array of what the token may do, as ApiToken.can checks it.
			t.text("abilities");
			t.bigInteger("expires_at").nullable();
			t.bigInteger("last_used_at").nullable();
		}),
);
