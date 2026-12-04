import { SpaceError } from "../errors.ts";
import { INFRA, resourceInfo, type Resource, type ResourceInfo } from "../resource.ts";
import type { DbOpen, MigrateOn } from "./database.ts";

/**
 * How a database is reached. `durable-object` is SQLite inside each Durable
 * Object instance (Cloudflare only).
 */
export type DbDriver = "d1" | "durable-object" | "libsql";

export interface DatabaseOptions {
	/** The SQL its migrations and queries are written in. Only `sqlite` for now. */
	readonly dialect?: "sqlite";
	/** Default: `d1` on Cloudflare, `libsql` on Node. */
	readonly driver?: DbDriver;
	/** `startup`: migrate as it opens. `call`: only through `<Name>Db.migrate()`. Default `startup`. */
	readonly migrateOn?: MigrateOn;
	/**
	 * `startup`: the App's `resources(manifest)` opens it. `manual`: the App
	 * opens it with `<Name>Db.layer(connection)`, as for a database per tenant,
	 * and the Platform makes nothing for it. Default `startup`.
	 */
	readonly open?: DbOpen;
}

export interface DatabaseInfo<Name extends string = string> extends ResourceInfo<"database", Name> {
	readonly dialect: "sqlite";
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
		return {
			[INFRA]: resourceInfo("database", name, {
				dialect: options.dialect ?? "sqlite",
				driver: options.driver,
				migrateOn: options.migrateOn ?? "startup",
				open: options.open ?? "startup",
				binding: `DB_${name.replaceAll("-", "_").toUpperCase()}`,
			}),
		};
	},
} as const;
