import { Cause, Context, Effect, Layer, Predicate, type Scope } from "effect";

import type { DbConnection } from "./db/connection.ts";
import type { DatabaseClass } from "./db/database.ts";
import { SpaceError } from "./errors.ts";
import type { ManifestDb, Unchecked } from "./manifest.ts";
import type { Resource } from "./resource.ts";
import type { Queue } from "./services/queue.ts";

/**
 * How the target reaches a database of the manifest, or `undefined` to leave
 * it out (Durable Object SQLite lives inside each object, not in the app).
 * The target's `platform` provides it; {@link databases} uses it.
 */
export class DbConnector extends Context.Service<
	DbConnector,
	(db: Unchecked<ManifestDb>) => Effect.Effect<DbConnection, unknown, Scope.Scope> | undefined
>()("spacefn/DbConnector") {}

/**
 * Whether {@link databases} applies pending migrations as they start, for a
 * database whose `migrateOn` is `startup`. `space repl` sets it to `false`:
 * a session never migrates, `space migrate` and the running App do.
 */
export const StartupMigrations = Context.Reference<boolean>("spacefn/StartupMigrations", {
	defaultValue: () => true,
});

const exportError = (code: string, file: string, message: string, hint: string) =>
	new SpaceError({ code, file, message, hint });

const defaultOf = (entry: { readonly module: unknown }) =>
	(entry.module as { default?: unknown }).default;

const databaseOf = (entry: Unchecked<ManifestDb>) => {
	const value = defaultOf(entry);
	return Predicate.hasProperty(value, "layer") && Predicate.isFunction(value.layer)
		? Effect.succeed(value as DatabaseClass)
		: Effect.fail(
				exportError(
					"DB_EXPORT",
					`.space/db/${entry.name}.ts`,
					"The generated database module is out of date",
					"Run space gen.",
				),
			);
};

/** Fails a layer with a SpaceError naming `what`, keeping the cause readable. */
const startError =
	(code: string, what: string) =>
	<A, E, R>(layer: Layer.Layer<A, E, R>): Layer.Layer<A, SpaceError, R> =>
		Layer.effectContext(
			Layer.build(layer).pipe(
				Effect.catchCause((cause) =>
					Effect.fail(
						new SpaceError({
							code,
							message: `${what} didn't start: ${Cause.pretty(cause)}`,
							hint: "Check its configuration and bindings.",
						}),
					),
				),
			),
		);

/**
 * Every database of the manifest, connected through the Platform's {@link DbConnector}
 * and migrated as it starts when `Database.make` says `migrateOn: "startup"`.
 * {@link resources} includes it.
 */
export const databases = (manifest: {
	readonly db: readonly Unchecked<ManifestDb>[];
}): Layer.Layer<any, SpaceError, DbConnector> =>
	// Contravariant in what it provides, so "any databases" is typed through Layer.Any.
	Layer.unwrap(
		Effect.gen(function* () {
			const connect = yield* DbConnector;
			const migrate = yield* StartupMigrations;
			const layers: Layer.Layer<any, SpaceError>[] = [];
			// A `manual` database is the app's to open, as for a database per tenant.
			for (const entry of manifest.db.filter((db) => db.open !== "manual")) {
				const Database = yield* databaseOf(entry);
				const connection = connect(entry);
				if (connection)
					layers.push(
						startError(
							"DB_START",
							`Database ${entry.name}`,
						)(Database.layer(connection, migrate ? {} : { migrate: false })),
					);
			}
			return layers.length === 0
				? Layer.empty
				: Layer.mergeAll(...(layers as [Layer.Layer<any, SpaceError>]));
		}),
	) as Layer.Any as Layer.Layer<any, SpaceError, DbConnector>;

/** A Resource with a runtime service: an env variable or a queue. */
const layerOf = (resource: Resource): Layer.Layer<any, SpaceError, any> | undefined => {
	const layer = (resource as { readonly layer?: unknown }).layer;
	return Layer.isLayer(layer) ? (layer as Layer.Layer<any, SpaceError, any>) : undefined;
};

/**
 * The services of every Resource the App lists in `infra/app.ts`: its env
 * variables, queues and databases, and only those. For the entry's
 * `services`, after the Platform's `platform(manifest)`.
 */
export const resources = (manifest: {
	readonly resources: readonly Resource[];
	readonly db: readonly Unchecked<ManifestDb>[];
}): Layer.Layer<any, SpaceError, DbConnector | Queue> =>
	Layer.mergeAll(
		databases(manifest),
		...manifest.resources.flatMap((resource) => {
			const layer = layerOf(resource);
			return layer ? [layer] : [];
		}),
	) as Layer.Any as Layer.Layer<any, SpaceError, DbConnector | Queue>;
