import { Migration } from "spacefn";

// The users, and their sessions for Auth.session: a session row is the SHA-256 of its cookie's token.
export default Migration.make((schema) =>
	schema
		.create("users", (t) => {
			t.id();
			t.string("email").unique();
			t.string("name");
			t.string("password");
			t.bigInteger("email_verified_at").nullable();
		})
		.create("sessions", (t) => {
			t.string("id", 64).primary();
			t.foreignId("user_id").constrained().cascadeOnDelete();
			t.bigInteger("expires_at");
			t.bigInteger("last_seen_at").index();
		}),
);
