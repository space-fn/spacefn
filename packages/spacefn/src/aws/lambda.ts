import { readFile, realpath, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { deserialize } from "node:v8";

import * as SQS from "@distilled.cloud/aws/sqs";
import { Config, Duration, Effect, Layer, ManagedRuntime, type Scope, Stream } from "effect";
import { OtlpExporter } from "effect/observability";
import {
	Bus,
	formatSpaceError,
	MailDriver,
	SpaceError,
	type ManifestDb,
	type SpaceApp,
	type SpaceManifest,
} from "spacefn";
import {
	appServices,
	clientPath,
	consumeBatch,
	DbConnector,
	fileResponse,
	internalError,
	jobsByQueue,
	libsqlFromConfig,
	noConsumer,
	postgresFromConfig,
	queueBinding,
	runSchedule,
	StaticFiles,
	webHandler,
	type DbConnection,
	type Delivery,
	type RequestHeaders,
	type Unchecked,
} from "spacefn/internal/runtime";
import { sharpImages } from "spacefn/internal/sharp";

import { isSesRecords, receiveSes, type SesRecord } from "./inbox.ts";
import { lockLayer } from "./lock.ts";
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
	// No Channels on AWS: `space check` refuses them.
	join: () => Effect.succeed(Stream.empty),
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
 * `spacefn/platform`): Kv, RateLimiter and Lock on DynamoDB, Blob and Bucket on S3,
 * Queue on SQS, a Bus that only answers once (see `onceBus`), Mail that logs,
 * an `HttpClient`, and how databases connect. Names and URLs come from the
 * Function's environment, which the deploy sets.
 */
export const platform = (manifest: Pick<SpaceManifest, "resources" | "dev">) =>
	Layer.mergeAll(kvLayer, rateLimiterLayer, lockLayer, blobLayer, bucketLayer, queueLayer).pipe(
		Layer.provideMerge(clients),
		Layer.merge(onceBus),
		Layer.merge(sharpImages),
		Layer.merge(MailDriver.platform(manifest)),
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
	| { readonly Records: readonly SesRecord[] }
	| ScheduleEvent;

/** The part of Lambda's context the handler reads. */
export interface LambdaContext {
	readonly getRemainingTimeInMillis?: () => number;
}

export interface LambdaOptions {
	/** The client build, served before the app. */
	readonly client?: string;
}

/** What Vite's client build holds; anything else goes as bytes. */
const TYPES: Record<string, string> = {
	".avif": "image/avif",
	".css": "text/css",
	".gif": "image/gif",
	".html": "text/html; charset=utf-8",
	".ico": "image/x-icon",
	".jpeg": "image/jpeg",
	".jpg": "image/jpeg",
	".js": "text/javascript",
	".json": "application/json",
	".map": "application/json",
	".mjs": "text/javascript",
	".mp3": "audio/mpeg",
	".mp4": "video/mp4",
	".otf": "font/otf",
	".pdf": "application/pdf",
	".png": "image/png",
	".svg": "image/svg+xml",
	".ttf": "font/ttf",
	".txt": "text/plain; charset=utf-8",
	".wasm": "application/wasm",
	".webm": "video/webm",
	".webmanifest": "application/manifest+json",
	".webp": "image/webp",
	".woff": "font/woff",
	".woff2": "font/woff2",
};

/** A file of the client build, or undefined to let the app answer. Hashed `/assets/` are cached for good. */
export const staticFile = async (
	root: string,
	method: string,
	url: string,
	headers: RequestHeaders = {},
): Promise<Response | undefined> => {
	const allowed = clientPath(method, url);
	if (!allowed) return undefined;
	const path = resolve(root, `.${allowed.pathname}`);
	if (!path.startsWith(root + sep)) return undefined;
	// A symlink in the build must not lead out of it.
	const [real, realRoot] = await Promise.all([realpath(path), realpath(root)]).catch(() => []);
	if (!real || !realRoot || !real.startsWith(realRoot + sep)) return undefined;
	const info = await stat(real).catch(() => undefined);
	if (!info?.isFile()) return undefined;
	return fileResponse(method, headers, {
		size: info.size,
		modified: info.mtimeMs,
		type: TYPES[extname(path)] ?? "application/octet-stream",
		cacheControl: allowed.cacheControl,
		read: async (start, end) => new Uint8Array(await readFile(real)).subarray(start, end),
	});
};

/**
 * A Function URL event as a web Request. Its host is the Function URL's own,
 * unless the entry's `trustProxy` says a proxy of yours is in front
 * (CloudFront with a custom domain): then it is the proxy's
 * `X-Forwarded-Host`, so origin checks and absolute URLs see the public host.
 */
export const toRequest = (event: FunctionUrlEvent, trustProxy = 0): Request => {
	const { http } = event.requestContext;
	const forwarded =
		trustProxy > 0 ? event.headers?.["x-forwarded-host"]?.split(",")[0]?.trim() : "";
	const domainName =
		forwarded && /^[a-z0-9.-]+(:\d+)?$/i.test(forwarded)
			? forwarded
			: event.requestContext.domainName;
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

/** An event stream still open this long before the invocation would end is ended. */
export const STREAM_END_MILLIS = 2000;
/** How long an event stream may stay open when Lambda doesn't say how long the invocation has. */
export const STREAM_MILLIS = 25_000;

const STREAM_ENDED =
	"An event stream was still open when its time on Lambda ran out, so it was ended with what it had sent. " +
	"A Lambda Function answers in one piece: a stream that doesn't end (Datastar.sse of a live Stream) can't be served on AWS. " +
	"Send the events you have and let the page ask again.";

/**
 * A response's whole body. An event stream is read for `millis` at most:
 * one that never ends would hold the Function until Lambda stops it, and the
 * browser would get an error with nothing in it.
 */
const readBody = async (response: Response, millis: number): Promise<Buffer> => {
	const live = response.headers.get("content-type")?.startsWith("text/event-stream");
	if (!live || !response.body) return Buffer.from(await response.arrayBuffer());
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<"late">((resolve) => {
		timer = setTimeout(() => resolve("late"), Math.max(0, millis));
	});
	try {
		for (;;) {
			const next = await Promise.race([reader.read(), late]);
			if (next === "late") {
				console.warn(STREAM_ENDED);
				// Runs the stream's finalizers, as a browser that left would.
				await reader.cancel().catch(() => {});
				break;
			}
			if (next.done) break;
			chunks.push(next.value);
		}
	} finally {
		clearTimeout(timer);
	}
	return Buffer.concat(chunks);
};

/**
 * A web Response as a Function URL result: cookies apart, the body base64.
 * An event stream gets `streamMillis` to end by itself.
 */
export const toResult = async (
	response: Response,
	streamMillis = STREAM_MILLIS,
): Promise<FunctionUrlResult> => {
	const headers: Record<string, string> = {};
	response.headers.forEach((value, name) => {
		if (name !== "set-cookie") headers[name] = value;
	});
	return {
		statusCode: response.status,
		headers,
		cookies: response.headers.getSetCookie(),
		body: (await readBody(response, streamMillis)).toString("base64"),
		isBase64Encoded: true,
	};
};

/** An SQS message's body; one that can't be read is undefined, which isn't a Job, so it is dropped. */
export const sqsBody = (record: Pick<SqsRecord, "body">): unknown => {
	try {
		// `/w` starts the base64 of a body from before bodies were JSON text.
		return record.body.startsWith("/w")
			? deserialize(Buffer.from(record.body, "base64"))
			: JSON.parse(record.body);
	} catch {
		return undefined;
	}
};

/** The two SQS calls that settle a message, on its receipt handle. */
export interface SqsActions {
	/** Deletes the message: its Job is done. */
	readonly remove: (receiptHandle: string) => Effect.Effect<unknown, unknown, any>;
	/** Keeps the message hidden for `seconds` from now, then it is delivered again. */
	readonly hide: (receiptHandle: string, seconds: number) => Effect.Effect<unknown, unknown, any>;
}

/** With less than this left of the invocation, no further Job of the batch is started. */
export const LAST_START_MILLIS = 5000;
/** A Job is interrupted this long before the invocation ends, so its run still counts and is settled. */
export const SETTLE_MILLIS = 1000;

/**
 * Runs one queue's records and answers with the ids Lambda must not delete.
 * Each message is deleted as its Job finishes, not when the batch returns: an
 * invocation that runs out of time reports nothing, and every message it
 * still held would be delivered again, the finished Jobs with them. When
 * little time is left (`remaining`, in milliseconds) the Jobs not started
 * yet go back to the queue for the next invocation, and a Job still running
 * a second before the end is interrupted, which counts as a failed run.
 */
export const consumeRecords = (
	queue: string,
	jobs: Parameters<typeof consumeBatch>[1],
	records: readonly SqsRecord[],
	sqs: SqsActions,
	remaining: () => number = () => Infinity,
): Effect.Effect<string[], never, any> =>
	Effect.gen(function* () {
		const settled = new Set<string>();
		const failed: string[] = [];
		const quietly = (what: string, effect: Effect.Effect<unknown, unknown, any>) =>
			effect.pipe(
				Effect.asVoid,
				Effect.catchCause((cause) => Effect.logWarning(what, cause)),
			);
		yield* consumeBatch(
			queue,
			jobs,
			records.map((record): Delivery => ({
				id: record.messageId,
				body: sqsBody(record),
				attempts: Number(record.attributes.ApproximateReceiveCount),
				// One that wasn't deleted here is deleted by Lambda, as it isn't reported as failed.
				ack: Effect.suspend(() => {
					settled.add(record.messageId);
					return quietly(
						"A finished Job's message wasn't deleted",
						sqs.remove(record.receiptHandle),
					);
				}) as Effect.Effect<void>,
				retry: (delay) =>
					Effect.suspend(() => {
						settled.add(record.messageId);
						failed.push(record.messageId);
						if (delay === undefined) return Effect.void;
						// It comes back once this passes, not at the queue's visibility timeout.
						const seconds = Math.min(
							43_200,
							Math.ceil(Duration.toSeconds(Duration.fromInputUnsafe(delay))),
						);
						return quietly("The retry's delay wasn't set", sqs.hide(record.receiptHandle, seconds));
					}) as Effect.Effect<void>,
			})),
			() => remaining() < LAST_START_MILLIS,
			() => remaining() - SETTLE_MILLIS,
		);
		for (const record of records) {
			if (settled.has(record.messageId)) continue;
			failed.push(record.messageId);
			yield* quietly("A Job not started wasn't put back", sqs.hide(record.receiptHandle, 0));
		}
		return failed;
	});

const logError = (error: unknown) =>
	console.error(error instanceof SpaceError ? formatSpaceError(error) : error);

const isSchedule = (event: LambdaEvent): event is ScheduleEvent =>
	(event as ScheduleEvent).spacefn === "schedule";
const recordsOf = (event: LambdaEvent): readonly unknown[] | undefined => {
	const records = (event as { Records?: unknown }).Records;
	return Array.isArray(records) ? records : undefined;
};

/** `arn:aws:sqs:region:account:shop-prod-emails` is `emails` under the prefix `shop-prod-`. */
const queueOf = (arn: string, prefix: string | undefined) => {
	const deployed = arn.slice(arn.lastIndexOf(":") + 1);
	return prefix && deployed.startsWith(prefix) ? deployed.slice(prefix.length) : deployed;
};

/**
 * Runs an App's `entry.ts` as an AWS Lambda handler: what `.space/lambda.ts`
 * exports. The app is built once per instance, on the first event, and
 * answers its Function URL, its SQS queues (each failed message is retried on
 * its own), its EventBridge schedule and its Inboxes' SES mail. An app that
 * couldn't start is built again on the next event.
 */
export const lambda = (space: SpaceApp, options: LambdaOptions = {}) => {
	type App = ReturnType<typeof makeApp>;
	let app: App | undefined;
	const makeApp = () => {
		const client = options.client;
		const runtime = ManagedRuntime.make(
			Layer.merge(
				appServices(space),
				client
					? Layer.succeed(StaticFiles, {
							lookup: (method, path, headers) => staticFile(resolve(client), method, path, headers),
						})
					: Layer.empty,
			) as Layer.Layer<any, unknown>,
		);
		const http = webHandler(space, runtime);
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

	const appFor = () => {
		if (app) return app;
		const made = makeApp();
		app = made;
		// A runtime keeps a failed build for good. Dropped, the next event builds the app again.
		made.runtime.context().catch(() => {
			if (app === made) app = undefined;
			void made.runtime.dispose().catch(() => {});
		});
		return made;
	};

	const records = (
		jobsOf: App["jobs"],
		records: readonly SqsRecord[],
		remaining: (() => number) | undefined,
	) =>
		Effect.gen(function* () {
			const prefix = process.env[QUEUE_PREFIX_VAR];
			const failures: { itemIdentifier: string }[] = [];
			const byQueue = new Map<string, SqsRecord[]>();
			for (const record of records) {
				const name = queueOf(record.eventSourceARN, prefix);
				byQueue.set(name, [...(byQueue.get(name) ?? []), record]);
			}
			for (const [name, batch] of byQueue) {
				const jobs = jobsOf.get(name);
				if (!jobs) return yield* noConsumer(name);
				const url = yield* Config.String(queueBinding(name));
				const failed = yield* consumeRecords(
					name,
					jobs,
					batch,
					{
						remove: (receiptHandle) =>
							SQS.deleteMessage({ QueueUrl: url, ReceiptHandle: receiptHandle }),
						hide: (receiptHandle, seconds) =>
							SQS.changeMessageVisibility({
								QueueUrl: url,
								ReceiptHandle: receiptHandle,
								VisibilityTimeout: seconds,
							}),
					},
					remaining,
				);
				for (const itemIdentifier of failed) failures.push({ itemIdentifier });
			}
			return { batchItemFailures: failures };
		});

	return async (event: LambdaEvent, context?: LambdaContext): Promise<unknown> => {
		const { runtime, http, jobs } = appFor();
		try {
			if (isSchedule(event))
				return await runtime.runPromise(
					runSchedule(space.options.schedule ?? [], event.cron, new Date()),
				);
			const received = recordsOf(event);
			// Mail an Inbox's SES receipt rule stored, with no body in the event.
			if (received && isSesRecords(received))
				return await runtime.runPromise(receiveSes(space.options.inboxes ?? [], received));
			if (received)
				return await runtime.runPromise(
					records(
						jobs,
						received as readonly SqsRecord[],
						context?.getRemainingTimeInMillis && (() => context.getRemainingTimeInMillis!()),
					),
				);
			const url = event as FunctionUrlEvent;
			const ip = url.requestContext.http.sourceIp;
			const request = toRequest(url, space.options.trustProxy);
			try {
				const response = await http.handler(request, ip);
				const left = context?.getRemainingTimeInMillis?.();
				return await toResult(
					response,
					left === undefined ? STREAM_MILLIS : left - STREAM_END_MILLIS,
				);
			} catch (error) {
				logError(error);
				return toResult(internalError(request));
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
