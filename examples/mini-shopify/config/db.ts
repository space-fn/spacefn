import { Database } from "spacefn";

/** The platform's database of shops, opened at startup like any other. */
export const PlatformDb = Database.make("platform", { driver: "libsql", migrateOn: "startup" });

/**
 * The schema of every shop's own database: opened per request by Shops, so
 * `App.entry` and the deploy leave it alone.
 */
export const ShopDb = Database.make("shop", {
	driver: "libsql",
	migrateOn: "startup",
	open: "manual",
});
