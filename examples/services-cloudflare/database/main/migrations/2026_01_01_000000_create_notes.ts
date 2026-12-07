import { Migration } from "spacefn";

export default Migration.make((schema) =>
	schema.create("notes", (t) => {
		t.id();
		t.text("text");
	}),
);
