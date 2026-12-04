import { SpaceError } from "../errors.ts";
import { INFRA, resourceInfo, type Resource, type ResourceInfo } from "../resource.ts";
import type { DbOpen, MigrateOn } from "./database.ts";

/** How a SQLite database is reached. `durable-object` is SQLite inside each Durable Object instance (Cloudflare only). */
export type SqliteDriver = "d1" | "durable-object" | "libsql";

/**
 * How a Postgres database is reached. `postgres`: any server at
 * `<BINDING>_URL` (Supabase, RDS, a container). `neon`: the Platform makes a
 * Neon project, behind Hyperdrive on Cloudflare.
 */
export type PostgresDriver = "postgres" | "neon";

export type DbDriver = SqliteDriver | PostgresDriver;

/** The SQL a database's migrations and queries are written in. */
export type DbDialect = "sqlite" | "postgres";

export const POSTGRES_DRIVERS: readonly DbDriver[] = ["postgres", "neon"];

/** The dialect a driver speaks. */
export const dialectOf = (driver: DbDriver): DbDialect =>
	POSTGRES_DRIVERS.includes(driver) ? "postgres" : "sqlite";

interface CommonOptions {
	/** `startup`: migrate as it opens. `call`: only through `<Name>Db.migrate()`. Default `startup`. */
	readonly migrateOn?: MigrateOn;
	/**
	 * `startup`: the App's `resources(manifest)` opens it. `manual`: the App
	 * opens it with `<Name>Db.layer(connection)`, as for a database per tenant,
	 * and the Platform makes nothing for it. Default `startup`.
	 */
	readonly open?: DbOpen;
}

export interface SqliteOptions extends CommonOptions {
	readonly dialect?: "sqlite";
	/** Default: `d1` on Cloudflare, `libsql` elsewhere. */
	readonly driver?: SqliteDriver;
}

export interface PostgresOptions extends CommonOptions {
	readonly dialect: "postgres";
	/** Default: `postgres`. */
	readonly driver?: PostgresDriver;
}

export type DatabaseOptions = SqliteOptions | PostgresOptions;

export interface DatabaseInfo<Name extends string = string> extends ResourceInfo<"database", Name> {
	readonly dialect: DbDialect;
	readonly driver: DbDriver | undefined;
	readonly migrateOn: MigrateOn;
	readonly open: DbOpen;
	/** The runtime binding, e.g. `DB_MAIN`. */
	readonly binding: string;
}

/**
 * A database, the **Resource** `Database.make` declares in `infra/db.ts`. Its
 * migrations and `.sql` queries are in `database/<name>/`; `space gen` writes its
 * service class, `<Name>Db`, to `.space/db/<name>.ts`.
 */
export type DatabaseResource<Name extends string> = Resource<DatabaseInfo<Name>>;

const NAME = /^[a-z][a-z0-9-]*$/;

export const Database = {
	/**
	 * ```ts
	 * // infra/db.ts
	 * export const Main = Database.make("main", { dialect: "sqlite" });
	 * export const Shop = Database.make("shop", { dialect: "postgres", driver: "neon" });
	 * ```
	 */
	make: <const Name extends string>(
		name: Name,
		options: DatabaseOptions = {},
	): DatabaseResource<Name> => {
		if (!NAME.test(name))
			throw new SpaceError({
				code: "NAME_INVALID",
				message: `Database "${name}" is not a valid name`,
				hint: "Use lowercase letters, digits and -, starting with a letter (e.g. main).",
				file: "infra/db.ts",
			});
		const dialect = options.dialect ?? "sqlite";
		if (options.driver && POSTGRES_DRIVERS.includes(options.driver) !== (dialect === "postgres"))
			throw new SpaceError({
				code: "DB_DRIVER",
				message: `Database "${name}" is ${dialect}, but its driver ${options.driver} is not`,
				hint:
					dialect === "postgres"
						? 'Use driver "postgres" or "neon".'
						: 'Use driver "d1", "durable-object" or "libsql", or dialect "postgres".',
				file: "infra/db.ts",
			});
		return {
			[INFRA]: resourceInfo("database", name, {
				dialect,
				driver: options.driver,
				migrateOn: options.migrateOn ?? "startup",
				open: options.open ?? "startup",
				binding: `DB_${name.replaceAll("-", "_").toUpperCase()}`,
			}),
		};
	},
} as const;
