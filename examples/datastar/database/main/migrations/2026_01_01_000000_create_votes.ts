import { Migration } from "spacefn";

export default Migration.make((schema) =>
	schema.create("votes", (t) => {
		t.string("choice").primary();
		t.integer("n");
	}),
);
