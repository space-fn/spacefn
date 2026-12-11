import { Context } from "effect";

import { SpaceError } from "../http/errors.ts";
import { INFRA, resourceInfo, type Resource, type ResourceInfo } from "../resource.ts";
import type { DbDialect } from "./connection.ts";
import type { DatabaseOf, DbOpen, MigrateOn } from "./database.ts";

/** How a SQLite database is reached. `durable-object` is SQLite inside each Durable Object instance (Cloudflare only). */
export type SqliteDriver = "d1" | "durable-object" | "libsql";

/**
 * How a Postgres database is reached: any server at `<BINDING>_URL` (Neon,
 * Supabase, RDS, a container), behind Hyperdrive on Cloudflare.
 */
export type PostgresDriver = "postgres";

export type DbDriver = SqliteDriver | PostgresDriver;

export type { DbDialect };

export const POSTGRES_DRIVERS: readonly DbDriver[] = ["postgres"];

/** The dialect a driver speaks. */
export const dialectOf = (driver: DbDriver): DbDialect =>
	POSTGRES_DRIVERS.includes(driver) ? "postgres" : "sqlite";

interface CommonOptions {
	/** `startup`: migrate as it opens. `call`: only through `Main.migrate()`. Default `startup`. */
	readonly migrateOn?: MigrateOn;
	/**
	 * `startup`: the App's `App.entry` opens it. `manual`: the App
	 * opens it with `Main.layer(connection)`, as for a database per tenant,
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
 * A database, the **Resource** `Database.make` declares in `config/db.ts`. Its
 * migrations and `.sql` queries are in `database/<name>/`, and `space gen` fills
 * it in from them: Models live in it (`db: Main`) and its queries are its own
 * (`yield* Main.listTodos()`).
 */
export type DatabaseResource<Name extends string> = Resource<DatabaseInfo<Name>> & DatabaseOf<Name>;

const NAME = /^[a-z][a-z0-9-]*$/;

export const Database = {
	/**
	 * ```ts
	 * // config/db.ts
	 * export const Main = Database.make("main", { dialect: "sqlite" });
	 * export const Shop = Database.make("shop", { dialect: "postgres" });
	 * ```
	 *
	 * Until `space gen` fills it in from `database/<name>/`, it has no queries.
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
				file: "config/db.ts",
			});
		const dialect = options.dialect ?? "sqlite";
		if (options.driver && POSTGRES_DRIVERS.includes(options.driver) !== (dialect === "postgres"))
			throw new SpaceError({
				code: "DB_DRIVER",
				message: `Database "${name}" is ${dialect}, but its driver ${options.driver} is not`,
				hint:
					dialect === "postgres"
						? 'Use driver "postgres".'
						: 'Use driver "d1", "durable-object" or "libsql", or dialect "postgres".',
				file: "config/db.ts",
			});
		return Object.assign(Context.Service<any, any>(`spacefn/db/${name}`), {
			[INFRA]: resourceInfo("database", name, {
				dialect,
				driver: options.driver,
				migrateOn: options.migrateOn ?? "startup",
				open: options.open ?? "startup",
				binding: `DB_${name.replaceAll("-", "_").toUpperCase()}`,
			}),
		}) as unknown as DatabaseResource<Name>;
	},
} as const;
