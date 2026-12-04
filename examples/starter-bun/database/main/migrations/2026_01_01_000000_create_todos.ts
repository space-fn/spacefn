import { Migration } from "spacefn";

export default Migration.make((schema) =>
	schema.create("todos", (t) => {
		t.id();
		t.string("title");
		t.boolean("done").default(false);
	}),
);
