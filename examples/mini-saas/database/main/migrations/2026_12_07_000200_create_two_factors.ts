import { Migration } from "spacefn";

// Two-factor sign-in: a user's TOTP secret (encrypted with APP_KEY), the hashes of their
// recovery codes, and when they confirmed it with a first code.
export default Migration.make((schema) =>
	schema.create("two_factors", (t) => {
		t.id();
		t.foreignId("user_id").unique().constrained().cascadeOnDelete();
		t.text("secret");
		t.text("recovery_codes");
		t.bigInteger("confirmed_at").nullable();
		t.bigInteger("last_step").nullable();
	}),
);
