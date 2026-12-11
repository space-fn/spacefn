import { Database } from "spacefn";

/** The platform's database of shops, opened at startup like any other. */
export const Platform = Database.make("platform", { driver: "libsql", migrateOn: "startup" });

/**
 * The schema of every shop's own database: opened per request by Shops, so
 * `resources(manifest)` and the deploy leave it alone.
 */
export const Shop = Database.make("shop", {
	driver: "libsql",
	migrateOn: "startup",
	open: "manual",
});
