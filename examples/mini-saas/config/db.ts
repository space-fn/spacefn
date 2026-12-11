import { Database } from "spacefn";

/** Workspaces, their members, projects and issues: the app's one database. */
export const Main = Database.make("main", { driver: "libsql", migrateOn: "startup" });
