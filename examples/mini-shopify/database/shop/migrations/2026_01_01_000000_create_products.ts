import { Migration } from "spacefn";

export default Migration.make((schema) =>
	schema.create("products", (t) => {
		t.id();
		t.string("name");
		// In cents.
		t.integer("price");
		t.integer("stock").default(0);
	}),
);
