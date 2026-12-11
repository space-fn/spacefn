import { ConfigProvider, Duration, Effect, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";
import { OtlpExporter } from "effect/observability";
import { MailDriver, type SpaceApp, type SpaceManifest } from "spacefn";
import { formatSpaceError, SpaceError } from "spacefn/internal/runtime";
import {
	appServices,
	BasinPipelines,
	claimSocket,
	cloudflareCron,
	consumeBatch,
	DbConnector,
	internalError,
	jobsByQueue,
	noConsumer,
	pipelinesOf,
	receiveMail,
	runSchedule,
	runScheduleOnce,
	scheduleCrons,
	SendEmailBindings,
	webHandler,
	type Delivery,
	type SocketSession,
} from "spacefn/internal/runtime";

import { binding, CloudflareEnv, configProvider, type WorkerEnv } from "./bindings.ts";
import { busLayer } from "./bus.ts";
import { connectFor } from "./db.ts";
import { claimForward } from "./forward.ts";
import { imagesLayer } from "./images.ts";
import { lockLayer } from "./lock.ts";
import { rateLimitStoreLayer } from "./rate-limiter.ts";
import { blobLayer, bucketLayer, kvLayer, MAX_DELAY_MILLIS, queueLayer } from "./storage.ts";

/**
 * What the Stack puts before each queue's name (`todo-prod-` for
 * `todo-prod-emails`), since queue names are unique per account. The Worker
 * strips it to find the queue's consumer; without it a queue's deployed name
 * is its name.
 */
export const QUEUE_PREFIX_VAR = "SPACE_QUEUE_PREFIX";

/**
 * The Cloudflare Platform's Capabilities, for the entry's `services` (through
 * `spacefn/platform`): Kv, Blob, Bucket, Queue, Bus, RateLimitStore and Lock on the Worker's
 * bindings, Mail that logs (put a real driver after it) and the `send_email` bindings `MailDriver.cloudflare` sends through, an `HttpClient`, how databases connect (D1 or libSQL), and the
 * Worker's vars and secrets as config. It reads the bindings from
 * `CloudflareEnv`, which the Worker provides.
 */
export const platform = (manifest: Pick<SpaceManifest, "resources" | "dev">) =>
	Layer.unwrap(
		Effect.gen(function* () {
			const env = yield* CloudflareEnv;
			return Layer.mergeAll(
				kvLayer(env),
				blobLayer(env),
				bucketLayer(env),
				imagesLayer(env, manifest.dev === true),
				queueLayer(env),
				busLayer(env),
				rateLimitStoreLayer(env),
				lockLayer(env),
				MailDriver.platform(manifest),
				// What MailDriver.cloudflare sends through.
				Layer.succeed(SendEmailBindings, (name: string) => binding(env, name, "send_email")),
				FetchHttpClient.layer,
				Layer.succeed(DbConnector, connectFor(env)),
				// Observe's Basin store writes through these.
				Layer.succeed(BasinPipelines, pipelinesOf(env)),
			).pipe(Layer.provideMerge(ConfigProvider.layer(configProvider(env))));
		}),
	);

const makeApp = (space: SpaceApp, env: WorkerEnv) => {
	// The Worker's bindings, for the platform and for the app's own code.
	const runtime = ManagedRuntime.make(
		appServices(space).pipe(Layer.provideMerge(Layer.succeed(CloudflareEnv, env))) as Layer.Layer<
			any,
			unknown
		>,
	);
	const http = webHandler(space, runtime);
	const prefix = env[QUEUE_PREFIX_VAR];
	const queueName = (deployed: string) =>
		typeof prefix === "string" && deployed.startsWith(prefix)
			? deployed.slice(prefix.length)
			: deployed;
	const flush = (ctx: ExecutionContext) =>
		ctx.waitUntil(
			runtime
				.runPromise(
					Effect.gen(function* () {
						// Telemetry is the entry's choice; without it there is nothing to flush.
						const flusher = yield* Effect.serviceOption(OtlpExporter.Flusher);
						if (flusher._tag === "Some") yield* flusher.value.flush;
					}),
				)
				.catch(() => {}),
		);
	const jobs = jobsByQueue(space.options.jobs ?? []);
	return { runtime, http, queueName, jobs, flush };
};

const logError = (error: unknown) =>
	console.error(error instanceof SpaceError ? formatSpaceError(error) : error);

const delivery = (message: Message): Delivery => ({
	id: message.id,
	body: message.body,
	attempts: message.attempts,
	ack: Effect.sync(() => message.ack()),
	retry: (delay) =>
		Effect.sync(() =>
			message.retry(
				delay === undefined
					? undefined
					: {
							// Queues refuses a longer one.
							delaySeconds: Math.ceil(Math.min(Duration.toMillis(delay), MAX_DELAY_MILLIS) / 1000),
						},
			),
		),
});

/**
 * A WebSocket Channel's socket, held by the Worker that admitted it: the
 * client's messages go to its session, and broadcasts reach it over the Bus.
 */
const acceptSocket = (session: SocketSession): Response => {
	const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
	server.accept();
	server.addEventListener("message", (event) => {
		if (typeof event.data === "string") session.message(event.data);
	});
	server.addEventListener("close", () => session.close());
	server.addEventListener("error", () => session.close());
	session.open({
		send: (text) => server.send(text),
		close: (code, reason) => server.close(code, reason),
	});
	return new Response(null, { status: 101, webSocket: client });
};

/**
 * Runs an App's `entry.ts` as a Worker: what `.space/entry.ts` default-exports. The
 * app (its services, migrated databases and routes) is built once per
 * isolate, on the first event, and shared by requests, queue batches and
 * scheduled tasks. Telemetry is flushed with `waitUntil` after each, so it doesn't delay
 * the response. The entry's `cloudflare.handlers` are added as they are.
 */
export const worker = (space: SpaceApp): ExportedHandler<WorkerEnv> => {
	const apps = new WeakMap<object, ReturnType<typeof makeApp>>();
	const appFor = (env: WorkerEnv) => {
		let app = apps.get(env);
		if (app) return app;
		const made = makeApp(space, env);
		apps.set(env, made);
		// A runtime keeps a failed build for good. Dropped, the next event builds the app again.
		made.runtime.context().catch(() => {
			if (apps.get(env) === made) apps.delete(env);
			void made.runtime.dispose().catch(() => {});
		});
		return made;
	};

	return {
		...space.options.cloudflare?.handlers,
		async fetch(request, env, ctx) {
			const app = appFor(env);
			try {
				// Cloudflare sets this header at its edge and drops a client's own.
				const ip = request.headers.get("cf-connecting-ip") ?? undefined;
				const response = await app.http.handler(request as unknown as Request, ip);
				const forwarded = claimForward(response);
				if (forwarded) return forwarded;
				const session = claimSocket(response);
				return session ? acceptSocket(session) : response;
			} catch (error) {
				logError(error);
				return internalError(request as unknown as Request);
			} finally {
				app.flush(ctx);
			}
		},

		async queue(batch, env, ctx) {
			const app = appFor(env);
			const name = app.queueName(batch.queue);
			try {
				await app.runtime.runPromise(
					Effect.gen(function* () {
						const jobs = app.jobs.get(name);
						if (!jobs) return yield* noConsumer(name);
						yield* consumeBatch(name, jobs, batch.messages.map(delivery));
					}),
				);
			} catch (error) {
				// Logged readably, then rethrown so the platform retries the batch or records the failure.
				logError(error);
				throw error;
			} finally {
				app.flush(ctx);
			}
		},

		async scheduled(controller, env, ctx) {
			const app = appFor(env);
			try {
				const tasks = space.options.schedule ?? [];
				// The trigger has its days of the week as names: see `cloudflareCron`.
				const fired = controller.cron.toUpperCase();
				const cron =
					scheduleCrons(tasks).find((cron) => cloudflareCron(cron).toUpperCase() === fired) ??
					controller.cron;
				// The time the trigger was for is the same on a second delivery, so it is told apart.
				await app.runtime.runPromise(
					controller.scheduledTime
						? runScheduleOnce(tasks, cron, new Date(controller.scheduledTime))
						: runSchedule(tasks, cron, new Date()),
				);
			} catch (error) {
				// Logged readably, then rethrown so the platform records the failure.
				logError(error);
				throw error;
			} finally {
				app.flush(ctx);
			}
		},

		// Mail from an Email Routing rule of an Inbox. It never throws: a throw would bounce it.
		...(space.options.inboxes?.length && {
			async email(message: ForwardableEmailMessage, env: WorkerEnv, ctx: ExecutionContext) {
				const app = appFor(env);
				try {
					const raw = new Uint8Array(await new Response(message.raw).arrayBuffer());
					await app.runtime.runPromise(
						receiveMail(space.options.inboxes ?? [], {
							from: message.from,
							to: message.to,
							raw,
							forward: (address) => Effect.tryPromise(() => message.forward(address)),
							reject: (reason) => Effect.sync(() => message.setReject(reason)),
						}),
					);
				} catch (error) {
					logError(error);
				} finally {
					app.flush(ctx);
				}
			},
		}),
	};
};
