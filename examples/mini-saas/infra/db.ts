import { Database } from "spacefn";

/** Workspaces, their members, projects and issues: one database both Apps share. */
export const Main = Database.make("main", { driver: "libsql", migrateOn: "startup" });
