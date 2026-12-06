import { Migration } from "spacefn";

// Workspaces, who is in each and with what role, and the invites still open.
export default Migration.make((schema) =>
	schema
		.create("workspaces", (t) => {
			t.id();
			t.string("slug").unique();
			t.string("name");
			// "free" or "pro": the billing stub flips it.
			t.string("plan", 16).default("free");
			t.timestamps();
		})
		.create("members", (t) => {
			t.id();
			t.foreignId("workspace_id").constrained().cascadeOnDelete();
			t.foreignId("user_id").constrained().cascadeOnDelete();
			// "owner", "admin" or "member".
			t.string("role", 16);
			t.timestamps();
			t.unique(["workspace_id", "user_id"]);
		})
		.create("invites", (t) => {
			t.id();
			t.foreignId("workspace_id").constrained().cascadeOnDelete();
			t.string("email");
			t.string("role", 16);
			t.bigInteger("accepted_at").nullable();
			t.timestamps();
		}),
);
