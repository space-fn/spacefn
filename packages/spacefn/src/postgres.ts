/**
 * A Postgres database over the wire protocol, on every target: Neon, Supabase,
 * RDS or a container. Give the connection to a database class for a database
 * the app opens itself (`"open": "manual"`):
 *
 * ```ts
 * import { postgres } from "spacefn/postgres";
 *
 * ShopDb.layer(postgres({ url: Redacted.make("postgres://...") }));
 * ```
 *
 * `pglite()` is Postgres in-process (`@effect/sql-pglite`), as the memory Platform runs it.
 */
export { postgres, type PostgresOptions } from "./db/postgres.ts";
export { pglite } from "./db/pglite.ts";
export type { DbConnection } from "./db/connection.ts";
