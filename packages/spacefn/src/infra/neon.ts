/**
 * A `neon` database's Neon project, made once per Stack. `@alchemy.run/neon`
 * is an optional peer, loaded only when a database uses the `neon` driver.
 */
import { Effect, Layer } from "effect";

import type { DeployApp, DeployDatabase } from "./stack.ts";

const load = () => import("@alchemy.run/neon");

/** Neon's Alchemy providers. Its API key is read only when a project is planned. */
export const neonProviders = (): Layer.Layer<any, never, any> =>
	Layer.unwrap(Effect.promise(load).pipe(Effect.map((Neon) => Neon.providers()))) as never;

/** The database's Neon project, shared by the Stack's Apps. */
export const neonProject = (app: DeployApp, db: DeployDatabase) =>
	Effect.flatMap(Effect.promise(load), (Neon) =>
		app.shared(`${db.binding}_NEON`, app.keep(Neon.Project(`${db.binding}_NEON`))),
	);
