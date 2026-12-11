// database/main/'s database: Postgres at DATABASE_URL, or PGlite in .space/ without it.
import { Database } from "spacefn";

export const Main = Database.make("main", { dialect: "postgres" });
