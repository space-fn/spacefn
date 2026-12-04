import { Migration } from "spacefn";

export default Migration.make((schema) =>
	schema.create("shops", (t) => {
		t.string("slug").primary();
		t.string("name");
		// Where the shop's own database is: libsql://... on Turso, file:... locally.
		t.string("url");
	}),
);
