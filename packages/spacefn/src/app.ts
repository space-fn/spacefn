import { Layer } from "effect";

import type { Middleware } from "./http/middleware.ts";
import { OnError, type ErrorHandler } from "./http/respond.ts";
import type { CronJob } from "./jobs/cron.ts";
import type { QueueConsumer } from "./jobs/queue.ts";
import type { SpaceManifest } from "./manifest.ts";

/** Options only the Node Platform reads. */
export interface NodeOptions {
	/** Default `PORT`, else 3000. */
	readonly port?: number;
	/** Default `HOST`, else every interface. */
	readonly hostname?: string;
	/** Seconds a connection may idle. Default 60, above live pages' 15s keepalive. */
	readonly idleTimeout?: number;
}

/** Options only the Cloudflare Platform reads. */
export interface CloudflareOptions {
	/**
	 * More Worker handlers, beside the `fetch`, `queue` and `scheduled` that
	 * spacefn makes: `email`, `tail`, ... Each gets the Worker's own arguments.
	 */
	readonly handlers?: Readonly<Record<string, (...args: any[]) => unknown>>;
}

export interface AppOptions {
	/**
	 * The App's services, in order: each layer can use the ones before it, and
	 * routes, pages, queues and crons can use them all. Start with the Platform's
	 * `platform(manifest)`, then `resources(manifest)`, telemetry and your own.
	 */
	readonly services?: readonly Layer.Any[];
	/** The consumers of the queues the App `consumes` in `infra/app.ts`. */
	readonly queues?: readonly QueueConsumer[];
	/** The jobs of the schedules the App `uses` in `infra/app.ts`. */
	readonly crons?: readonly CronJob[];
	/** Middleware around every request, outside `app/routes/_middleware.ts`: `staticFiles()`, ... */
	readonly before?: readonly Middleware[];
	/** Effect `HttpRouter` layers beside the file routes, e.g. an `HttpApi`. */
	readonly routes?: readonly Layer.Any[];
	/** What a failed request answers with. Default `errorPage`. */
	readonly onError?: ErrorHandler;
	readonly node?: NodeOptions;
	readonly cloudflare?: CloudflareOptions;
}

type ServicesIn<L> = L extends Layer.Layer<any, any, infer R> ? R : never;
type QueuesIn<C> = C extends QueueConsumer<any, any, infer R> ? R : never;
type CronsIn<J> = J extends CronJob<any, infer R> ? R : never;

/**
 * The App as its `entry.ts` describes it, for a Platform to run. `R` is what
 * its services, consumers and jobs need, for the check in `App.make`.
 */
export interface SpaceApp<R = any> {
	readonly manifest: SpaceManifest;
	readonly options: AppOptions;
	readonly "~spacefn/requires"?: (_: never) => R;
}

/**
 * Describes the App, in its `entry.ts`: the file conventions (`manifest`)
 * and what runs with them. The generated Worker or Node server runs it.
 *
 * ```ts
 * export default app(manifest, {
 *   services: [platform(manifest), resources(manifest), telemetry(manifest.name)],
 *   queues: [SendEmails],
 *   crons: [cron(Nightly, Sessions.deleteExpired)],
 *   before: [staticFiles()],
 * });
 * ```
 */
export const app = <
	L extends Layer.Any = never,
	Q extends QueueConsumer = never,
	C extends CronJob = never,
>(
	manifest: SpaceManifest,
	options?: Omit<AppOptions, "services" | "queues" | "crons"> & {
		readonly services?: readonly L[];
		readonly queues?: readonly Q[];
		readonly crons?: readonly C[];
	},
): SpaceApp<ServicesIn<L> | QueuesIn<Q> | CronsIn<C>> => ({
	manifest,
	options: options ?? {},
});

/** The app's services as one layer, each with the ones before it, and its `onError`. */
export const appServices = (app: SpaceApp): Layer.Layer<any, unknown, any> => {
	let services = Layer.empty as Layer.Any as Layer.Layer<any, unknown, any>;
	for (const layer of app.options.services ?? [])
		services = Layer.provideMerge(layer as Layer.Layer<any, unknown, any>, services);
	return app.options.onError
		? Layer.merge(services, Layer.succeed(OnError, app.options.onError))
		: services;
};
