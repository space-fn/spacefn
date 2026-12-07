import { Migration } from "spacefn";

// Each workspace's projects, their issues, and the comments and files on an issue.
export default Migration.make((schema) =>
	schema
		.create("projects", (t) => {
			t.id();
			t.foreignId("workspace_id").constrained().cascadeOnDelete();
			// The issues' prefix, like "WEB" in WEB-12.
			t.string("key", 8);
			t.string("name");
			t.integer("next_number").default(1);
			t.timestamps();
			t.unique(["workspace_id", "key"]);
		})
		.create("issues", (t) => {
			t.id();
			t.foreignId("project_id").constrained().cascadeOnDelete();
			t.integer("number");
			t.string("title");
			t.text("body").default("");
			// "todo", "doing" or "done".
			t.string("status", 16).default("todo").index();
			// 0 none, 1 low, 2 medium, 3 high.
			t.integer("priority").default(0);
			t.foreignId("assignee_id").nullable().constrained("users").nullOnDelete();
			t.date("due_on").nullable();
			t.timestamps();
			t.unique(["project_id", "number"]);
		})
		.create("comments", (t) => {
			t.id();
			t.foreignId("issue_id").constrained().cascadeOnDelete();
			t.foreignId("user_id").constrained().cascadeOnDelete();
			t.text("body");
			t.timestamps();
		})
		.create("attachments", (t) => {
			t.id();
			t.foreignId("issue_id").constrained().cascadeOnDelete();
			// Where the file is in the attachments Bucket.
			t.string("key").unique();
			t.string("name");
			t.string("type");
			t.integer("size");
			t.timestamps();
		}),
);
