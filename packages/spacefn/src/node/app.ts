import { Cause, Context, Effect, Fiber, Layer, ManagedRuntime, Option } from "effect";
import { FetchHttpClient, HttpRouter, HttpServer, HttpServerRequest } from "effect/http";
import { formatSpaceError, Mail, SpaceError, type SpaceApp, type SpaceManifest } from "spacefn";
import { appServices, DbConnector, httpLayer, routerConfig } from "spacefn/internal/runtime";

import { blobLayer, bucketLayer } from "./blob.ts";
import { busLayer } from "./bus.ts";
import { connect } from "./db.ts";
import { kvLayer } from "./kv.ts";
import { consumeQueues, queueLayer } from "./queue.ts";
import { rateLimiterLayer } from "./rate-limiter.ts";
import { runScheduler } from "./scheduler.ts";
import { SpaceState } from "./state.ts";

/**
 * The Node Platform's Capabilities, for the entry's `services` (through
 * `spacefn/platform`): Kv, Blob, Bucket, Queue, Bus and RateLimiter on the App's state
 * database and files, Mail that logs (put a real driver after it), an `HttpClient`, and how databases connect (libSQL).
 * Config comes from the environment (Bun loads `.env`).
 */
export const platform = (_manifest: Pick<SpaceManifest, "resources">) =>
	Layer.mergeAll(kvLayer, rateLimiterLayer, queueLayer, busLayer, Mail.log).pipe(
		// Kept in the app's context too: the queue consumers claim from it.
		Layer.provideMerge(SpaceState.layer),
		Layer.merge(blobLayer()),
		Layer.merge(bucketLayer()),
		Layer.merge(FetchHttpClient.layer),
		Layer.merge(Layer.succeed(DbConnector, connect)),
	);

/** The client's address from the server, for `clientAddress`. */
class ClientIp extends Context.Service<ClientIp, string | undefined>()("spacefn/node/ClientIp") {}

export interface NodeApp {
	readonly manifest: SpaceManifest;
	/** The entry's `node` options. */
	readonly options: NonNullable<SpaceApp["options"]["node"]>;
	/** The app's services, built once, on first use; the Jobs and the scheduler run on it too. */
	readonly runtime: ManagedRuntime.ManagedRuntime<any, unknown>;
	/** Answers a request. A failure to start is logged and answered with a 500. */
	readonly fetch: (request: Request, clientIp?: string) => Promise<Response>;
	/**
	 * Runs the Jobs and the schedule in this process, for the dev server;
	 * `serve` runs them in their own processes instead. Returns how to stop them.
	 */
	readonly startJobs: () => () => Promise<void>;
	/** Stops the app: open requests are cut, then services are closed (telemetry is flushed). */
	readonly dispose: () => Promise<void>;
}

export const logError = (error: unknown) =>
	console.error(error instanceof SpaceError ? formatSpaceError(error) : error);

/**
 * Runs an App's `entry.ts` on the Node Platform (on Bun): what `.space/app.ts` default-exports for the
 * Vite dev server, which calls its `fetch`. `serve` runs it in production,
 * with `extra` services of its own (the client build's files).
 */
export const nodeApp = (space: SpaceApp, extra: Layer.Any = Layer.empty): NodeApp => {
	const { manifest } = space;
	// What the entry's services still need is a startup error, reported by fetch and serve.
	const runtime = ManagedRuntime.make(
		Layer.merge(appServices(space), extra as Layer.Layer<any>) as Layer.Layer<any, unknown>,
	);
	const http = HttpRouter.toWebHandler(
		httpLayer(manifest, Layer.effectContext(runtime.contextEffect), {
			before: space.options.before ?? [],
			routes: space.options.routes ?? [],
		}).pipe(Layer.provide(HttpServer.layerServices)),
		{
			memoMap: runtime.memoMap,
			routerConfig,
			middleware: (handle) =>
				Effect.gen(function* () {
					const ip = yield* ClientIp;
					return yield* ip === undefined
						? handle
						: Effect.updateService(handle, HttpServerRequest.HttpServerRequest, (request) =>
								request.modify({ remoteAddress: Option.some(ip) }),
							);
				}),
		},
	);
	return {
		manifest,
		options: space.options.node ?? {},
		runtime,
		fetch: async (request, clientIp) => {
			try {
				return await http.handler(request, Context.make(ClientIp, clientIp));
			} catch (error) {
				logError(error);
				return Response.json({ error: "InternalServerError" }, { status: 500 });
			}
		},
		startJobs: () => {
			const jobs = runtime.runFork(
				Effect.all(
					[consumeQueues(space.options.jobs ?? []), runScheduler(space.options.schedule ?? [])],
					{
						concurrency: "unbounded",
						discard: true,
					},
				).pipe(
					Effect.tapCause((cause) =>
						Cause.hasInterruptsOnly(cause)
							? Effect.void
							: Effect.logError("Jobs and schedule stopped", cause),
					),
				),
			);
			return () => Effect.runPromise(Fiber.interrupt(jobs)).then(() => undefined);
		},
		dispose: async () => {
			await http.dispose();
			await runtime.dispose();
		},
	};
};
