// Without TURSO_API_TOKEN, each shop's database is a local file under .space/data/shops/.
import { Crypt, Env } from "spacefn";

/** Your Turso organization's slug. */
export const TursoOrg = Env.string("TURSO_ORG", { optional: true });
/** A Platform API token, to create the shops' databases: `turso auth api-tokens mint`. */
export const TursoApiToken = Env.secret("TURSO_API_TOKEN", { optional: true });
/** The group the shops' databases go in. */
export const TursoGroup = Env.string("TURSO_GROUP", { default: "default" });
/** A token for every database in the group: `turso group tokens create <group>`. */
export const TursoGroupToken = Env.secret("TURSO_GROUP_TOKEN", { optional: true });
/** Who hears about each new shop. */
export const AdminEmail = Env.string("ADMIN_EMAIL", { default: "admin@example.com" });
/** Encrypts Crypt.encrypted fields, e.g. each shop's database URL: `space key:generate`. */
export const AppKey = Crypt.Key;
/** Old keys that still decrypt, after `space key:generate --rotate`. */
export const AppPreviousKeys = Crypt.PreviousKeys;
