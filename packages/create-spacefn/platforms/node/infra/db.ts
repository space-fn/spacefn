// database/main/'s database: a libSQL file in /data, or a server with DB_MAIN_URL and DB_MAIN_AUTH_TOKEN.
import { Database } from "spacefn";

export const Main = Database.make("main", { driver: "libsql", migrateOn: "startup" });
