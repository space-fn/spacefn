import { Migration } from "spacefn";

export default Migration.make((schema) =>
	schema.create("notes", (t) => {
		t.id();
		t.string("title");
		t.boolean("pinned").default(false);
	}),
);
