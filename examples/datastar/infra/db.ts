import { Database } from "spacefn";

export const Main = Database.make("main", { driver: "d1", migrateOn: "startup" });
