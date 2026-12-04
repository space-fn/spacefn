// database/main/'s database: D1 on Cloudflare, migrated when the app starts.
import { Database } from "spacefn";

export const Main = Database.make("main", { driver: "d1", migrateOn: "startup" });
