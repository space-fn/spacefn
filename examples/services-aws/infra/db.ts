// database/main/'s database: Postgres at DB_MAIN_URL (Supabase, RDS, Neon or your own).
// In tests it is a fresh in-memory Postgres (pglite).
import { Database } from "spacefn";

export const Main = Database.make("main", { dialect: "postgres", migrateOn: "startup" });
