import { readFile, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { deserialize } from "node:v8";

import * as SQS from "@distilled.cloud/aws/sqs";
import {
	Config,
	Context,
	Duration,
	Effect,
	Layer,
	ManagedRuntime,
	Option,
	type Scope,
	Stream,
} from "effect";
import { HttpRouter, HttpServer, HttpServerRequest } from "effect/http";
import { OtlpExporter } from "effect/observability";
import {
	Bus,
	formatSpaceError,
	Mail,
	SpaceError,
	type ManifestDb,
	type SpaceApp,
	type SpaceManifest,
} from "spacefn";
import {
	appServices,
	consumeBatch,
	DbConnector,
	jobsByQueue,
	httpLayer,
	libsqlFromConfig,
	noConsumer,
	postgresFromConfig,
	queueBinding,
	routerConfig,
	runSchedule,
	StaticFiles,
	type DbConnection,
	type Delivery,
	type Unchecked,
} from "spacefn/internal/runtime";

import {
	blobLayer,
	bucketLayer,
	clients,
	kvLayer,
	queueLayer,
	rateLimiterLayer,
} from "./storage.ts";

/** What the Stack puts before each queue's name, as on Cloudflare: `shop-prod-` for `shop-prod-emails`. */
export const QUEUE_PREFIX_VAR = "SPACE_QUEUE_PREFIX";

/**
 * A Lambda's response is sent whole once its handler returns, so nothing can
 * be pushed to an open page. Live Queries answer once: no topic ever has a
 * message, and `Bus.watch` ends after its first run.
 */
const onceBus = Layer.succeed(Bus, {
	publish: () => Effect.void,
	subscribe: () => Effect.succeed(Stream.empty),
});

/**
 * How a Lambda reaches each database: Postgres (and Neon) at `<BINDING>_URL`,
 * libSQL at its remote `<BINDING>_URL`. A Function has no disk to keep a
 * database on, and D1 and Durable Objects are Cloudflare's.
 */
const connect = (db: Unchecked<ManifestDb>): Effect.Effect<DbConnection, unknown, Scope.Scope> => {
	switch (db.driver) {
		case "postgres":
		case "neon":
			// One request at a time per instance: a few connections are plenty.
			return postgresFromConfig(db.binding, { maxConnections: 2 });
		case "libsql":
			return libsqlFromConfig(db.binding);
		default:
			return Effect.fail(
				new SpaceError({
					code: "DB_DRIVER",
					message: `Database ${db.name} uses ${db.driver}, which only runs on Cloudflare`,
					hint: 'Use dialect "postgres", or a remote libSQL database, on AWS.',
				}),
			);
	}
};

/**
 * The AWS Platform's Capabilities, for the entry's `services` (through
 * `spacefn/platform`): Kv and RateLimiter on DynamoDB, Blob and Bucket on S3,
 * Queue on SQS, a Bus that only answers once (see `onceBus`), Mail that logs,
 * an `HttpClient`, and how databases connect. Names and URLs come from the
 * Function's environment, which the deploy sets.
 */
export const platform = (_manifest: Pick<SpaceManifest, "resources">) =>
	Layer.mergeAll(kvLayer, rateLimiterLayer, blobLayer, bucketLayer, queueLayer).pipe(
		Layer.provideMerge(clients),
		Layer.merge(onceBus),
		Layer.merge(Mail.log),
		Layer.merge(Layer.succeed(DbConnector, connect)),
	);

/** The parts of a Function URL (payload 2.0) request the handler reads. */
export interface FunctionUrlEvent {
	readonly rawPath: string;
	readonly rawQueryString?: string;
	readonly headers?: Record<string, string | undefined>;
	readonly cookies?: readonly string[];
	readonly body?: string;
	readonly isBase64Encoded?: boolean;
	readonly requestContext: {
		readonly domainName: string;
		readonly http: { readonly method: string; readonly sourceIp?: string };
	};
}

export interface FunctionUrlResult {
	readonly statusCode: number;
	readonly headers: Record<string, string>;
	readonly cookies: string[];
	readonly body: string;
	readonly isBase64Encoded: true;
}

/** The parts of an SQS record the handler reads. */
export interface SqsRecord {
	readonly messageId: string;
	readonly receiptHandle: string;
	readonly body: string;
	readonly eventSourceARN: string;
	readonly attributes: { readonly ApproximateReceiveCount: string };
}

/** What the deploy's EventBridge rules send: the cron that fired. */
export interface ScheduleEvent {
	readonly spacefn: "schedule";
	readonly cron: string;
}

export type LambdaEvent =
	| FunctionUrlEvent
	| { readonly Records: readonly SqsRecord[] }
	| ScheduleEvent;

export interface LambdaOptions {
	/** The client build, served before the app. */
	readonly client?: string;
}

const TYPES: Record<string, string> = {
	".css": "text/css",
	".html": "text/html; charset=utf-8",
	".ico": "image/x-icon",
	".js": "text/javascript",
	".json": "application/json",
	".png": "image/png",
	".svg": "image/svg+xml",
	".txt": "text/plain; charset=utf-8",
	".webp": "image/webp",
	".woff2": "font/woff2",
};

/** A file of the client build, or undefined to let the app answer. Hashed `/assets/` are cached for good. */
export const staticFile = async (
	root: string,
	method: string,
	url: string,
): Promise<Response | undefined> => {
	if (method !== "GET" && method !== "HEAD") return undefined;
	let pathname: string;
	try {
		pathname = decodeURIComponent(url);
	} catch {
		return undefined;
	}
	const path = resolve(root, `.${pathname}`);
	if (!path.startsWith(root + sep)) return undefined;
	const info = await stat(path).catch(() => undefined);
	if (!info?.isFile()) return undefined;
	return new Response(method === "HEAD" ? null : new Uint8Array(await readFile(path)), {
		headers: {
			"content-type": TYPES[extname(path)] ?? "application/octet-stream",
			"content-length": String(info.size),
			"cache-control": pathname.startsWith("/assets/")
				? "public, max-age=31536000, immutable"
				: "no-cache",
		},
	});
};

/** A Function URL event as a web Request. */
export const toRequest = (event: FunctionUrlEvent): Request => {
	const { domainName, http } = event.requestContext;
	const query = event.rawQueryString ? `?${event.rawQueryString}` : "";
	const headers = new Headers();
	for (const [name, value] of Object.entries(event.headers ?? {}))
		if (value !== undefined) headers.set(name, value);
	if (event.cookies?.length) headers.set("cookie", event.cookies.join("; "));
	const body =
		event.body === undefined || http.method === "GET" || http.method === "HEAD"
			? undefined
			: event.isBase64Encoded
				? Buffer.from(event.body, "base64")
				: event.body;
	return new Request(`https://${domainName}${event.rawPath}${query}`, {
		method: http.method,
		headers,
		...(body === undefined ? {} : { body }),
	});
};

/** A web Response as a Function URL result: cookies apart, the body base64. */
export const toResult = async (response: Response): Promise<FunctionUrlResult> => {
	const headers: Record<string, string> = {};
	response.headers.forEach((value, name) => {
		if (name !== "set-cookie") headers[name] = value;
	});
	return {
		statusCode: response.status,
		headers,
		cookies: response.headers.getSetCookie(),
		body: Buffer.from(await response.arrayBuffer()).toString("base64"),
		isBase64Encoded: true,
	};
};

/** The caller's address from the Function URL, for `clientAddress`. */
class ClientIp extends Context.Service<ClientIp, string | undefined>()("spacefn/aws/ClientIp") {}

const logError = (error: unknown) =>
	console.error(error instanceof SpaceError ? formatSpaceError(error) : error);

const isSchedule = (event: LambdaEvent): event is ScheduleEvent =>
	(event as ScheduleEvent).spacefn === "schedule";
const isSqs = (event: LambdaEvent): event is { readonly Records: readonly SqsRecord[] } =>
	Array.isArray((event as { Records?: unknown }).Records);

/** `arn:aws:sqs:region:account:shop-prod-emails` is `emails` under the prefix `shop-prod-`. */
const queueOf = (arn: string, prefix: string | undefined) => {
	const deployed = arn.slice(arn.lastIndexOf(":") + 1);
	return prefix && deployed.startsWith(prefix) ? deployed.slice(prefix.length) : deployed;
};

/**
 * Runs an App's `entry.ts` as an AWS Lambda handler: what `.space/lambda.ts`
 * exports. The app is built once per instance, on the first event, and
 * answers its Function URL, its SQS queues (each failed message is retried on
 * its own) and its EventBridge schedule.
 */
export const lambda = (space: SpaceApp, options: LambdaOptions = {}) => {
	let app: ReturnType<typeof makeApp> | undefined;
	const makeApp = () => {
		const { manifest } = space;
		const client = options.client;
		const runtime = ManagedRuntime.make(
			Layer.merge(
				appServices(space),
				client
					? Layer.succeed(StaticFiles, {
							lookup: (method, path) => staticFile(resolve(client), method, path),
						})
					: Layer.empty,
			) as Layer.Layer<any, unknown>,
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
		return { runtime, http, jobs: jobsByQueue(space.options.jobs ?? []) };
	};
	const flush = (runtime: ManagedRuntime.ManagedRuntime<any, unknown>) =>
		runtime
			.runPromise(
				Effect.gen(function* () {
					// Telemetry is the entry's choice; without it there is nothing to flush.
					const flusher = yield* Effect.serviceOption(OtlpExporter.Flusher);
					if (flusher._tag === "Some") yield* flusher.value.flush;
				}),
			)
			.catch(() => {});

	const records = (records: readonly SqsRecord[]) =>
		Effect.gen(function* () {
			const prefix = process.env[QUEUE_PREFIX_VAR];
			const failures: { itemIdentifier: string }[] = [];
			const byQueue = new Map<string, SqsRecord[]>();
			for (const record of records) {
				const name = queueOf(record.eventSourceARN, prefix);
				byQueue.set(name, [...(byQueue.get(name) ?? []), record]);
			}
			for (const [name, batch] of byQueue) {
				const jobs = app!.jobs.get(name);
				if (!jobs) return yield* noConsumer(name);
				const url = yield* Config.String(queueBinding(name));
				yield* consumeBatch(
					name,
					jobs,
					batch.map((record): Delivery => ({
						id: record.messageId,
						body: deserialize(Buffer.from(record.body, "base64")),
						attempts: Number(record.attributes.ApproximateReceiveCount),
						// A message not reported as failed is deleted by Lambda.
						ack: Effect.void,
						retry: (delay) =>
							Effect.gen(function* () {
								failures.push({ itemIdentifier: record.messageId });
								if (delay === undefined) return;
								// It comes back once this passes, not at the queue's visibility timeout.
								yield* SQS.changeMessageVisibility({
									QueueUrl: url,
									ReceiptHandle: record.receiptHandle,
									VisibilityTimeout: Math.min(
										43_200,
										Math.ceil(Duration.toSeconds(Duration.fromInputUnsafe(delay))),
									),
								}).pipe(
									Effect.catchCause((cause) =>
										Effect.logWarning("The retry's delay wasn't set", cause),
									),
								);
							}) as Effect.Effect<void>,
					})),
				);
			}
			return { batchItemFailures: failures };
		});

	return async (event: LambdaEvent): Promise<unknown> => {
		app ??= makeApp();
		const { runtime, http } = app;
		try {
			if (isSchedule(event))
				return await runtime.runPromise(runSchedule(space.options.schedule ?? [], event.cron));
			if (isSqs(event)) return await runtime.runPromise(records(event.Records));
			const ip = event.requestContext.http.sourceIp;
			try {
				return await toResult(await http.handler(toRequest(event), Context.make(ClientIp, ip)));
			} catch (error) {
				logError(error);
				return toResult(Response.json({ error: "InternalServerError" }, { status: 500 }));
			}
		} catch (error) {
			// Logged readably, then rethrown so Lambda retries or records the failure.
			logError(error);
			throw error;
		} finally {
			await flush(runtime);
		}
	};
};
