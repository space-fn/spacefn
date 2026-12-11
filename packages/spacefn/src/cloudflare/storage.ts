import { Effect, Layer, Option, Schema, Stream } from "effect";
import {
	Blob,
	BlobError,
	Bucket,
	KvError,
	Queue,
	QueueError,
	type BlobShape,
	type OpenedBlob,
} from "spacefn";
import {
	bucketBinding,
	bucketUploadsBinding,
	delayMillis,
	encodeBody,
	KvService,
	queueBinding,
} from "spacefn/internal/runtime";

import { binding, type WorkerEnv } from "./bindings.ts";
import { presignR2Put, R2S3Credentials } from "./r2-presign.ts";

/** The Workers KV namespace `Kv` uses. */
export const KV_BINDING = "KV";
/** The R2 bucket `Blob` uses. */
export const BLOB_BINDING = "BLOB";

/** Workers KV refuses shorter expiries, so shorter TTLs are raised to this. */
const MIN_KV_TTL_SECONDS = 60;

/**
 * `Kv` on Workers KV. Reads are eventually consistent across locations, and a
 * TTL under 60 seconds is raised to 60, the shortest Workers KV keeps.
 */
export const kvLayer = (env: WorkerEnv): Layer.Layer<KvService> =>
	Layer.sync(KvService, () => {
		const kv = () => binding<KVNamespace>(env, KV_BINDING, "Workers KV");
		const fail = (operation: KvError["operation"], key: string) => (cause: unknown) =>
			new KvError({ operation, key, cause });
		return {
			get: (key) =>
				Effect.tryPromise({ try: () => kv().get(key), catch: fail("get", key) }).pipe(
					Effect.map(Option.fromNullishOr),
				),
			set: (key, value, options) =>
				Effect.flatMap(KvService.ttlMillis(key, options), (ttl) =>
					Effect.tryPromise({
						try: () =>
							kv().put(
								key,
								value,
								ttl === undefined
									? undefined
									: { expirationTtl: Math.max(MIN_KV_TTL_SECONDS, Math.ceil(ttl / 1000)) },
							),
						catch: fail("set", key),
					}),
				),
			delete: (key) =>
				Effect.tryPromise({ try: () => kv().delete(key), catch: fail("delete", key) }),
		};
	});

/** The objects of one R2 bucket. */
const r2 = (bucket: () => R2Bucket): BlobShape => {
	const fail = (operation: BlobError["operation"], key: string) => (cause: unknown) =>
		new BlobError({ operation, key, cause });
	return {
		put: (key, body, options) =>
			Effect.gen(function* () {
				yield* Blob.checkKey(key);
				const metadata = options?.contentType
					? { httpMetadata: { contentType: options.contentType } }
					: {};
				if (!Stream.isStream(body)) {
					yield* Effect.tryPromise({
						try: () => bucket().put(key, body, metadata),
						catch: fail("put", key),
					});
					return;
				}
				// R2 takes a stream only when it knows the length up front.
				const source = Stream.toReadableStream(Blob.sizedStream(key, body, options));
				yield* Effect.tryPromise({
					try: () => {
						const fixed = new FixedLengthStream(options?.size ?? 0);
						return Promise.all([
							source.pipeTo(fixed.writable),
							bucket().put(key, fixed.readable, metadata),
						]);
					},
					catch: fail("put", key),
				});
			}),
		open: (key) =>
			Effect.tryPromise({
				try: () => bucket().get(key),
				catch: fail("get", key),
			}).pipe(
				Effect.map((object) =>
					Option.map(Option.fromNullishOr(object), (found): OpenedBlob => ({
						key,
						stream: Stream.fromReadableStream({
							evaluate: () => found.body,
							onError: fail("get", key),
						}),
						size: found.size,
						contentType: found.httpMetadata?.contentType,
						uploadedAt: found.uploaded,
					})),
				),
			),
		get: (key) =>
			Effect.tryPromise({
				try: async () => {
					const object = await bucket().get(key);
					if (!object) return Option.none();
					const body = new Uint8Array(await object.arrayBuffer());
					return Option.some({
						key,
						body,
						size: object.size,
						contentType: object.httpMetadata?.contentType,
						uploadedAt: object.uploaded,
					});
				},
				catch: fail("get", key),
			}),
		delete: (key) =>
			Effect.tryPromise({ try: () => bucket().delete(key), catch: fail("delete", key) }),
		list: (options) =>
			Effect.tryPromise({
				try: async () => {
					const keys: string[] = [];
					const limit = Blob.listLimit(options);
					let cursor: string | undefined;
					while (keys.length < limit) {
						const page = await bucket().list({
							...(options?.prefix === undefined ? {} : { prefix: options.prefix }),
							...(cursor === undefined ? {} : { cursor }),
							limit: Math.min(1000, limit - keys.length),
						});
						keys.push(...page.objects.map((object) => object.key));
						if (!page.truncated) break;
						cursor = page.cursor;
					}
					return keys;
				},
				catch: fail("list", options?.prefix ?? ""),
			}),
	};
};

/** `Blob` on R2. */
export const blobLayer = (env: WorkerEnv): Layer.Layer<Blob> =>
	Layer.sync(Blob, () => r2(() => binding<R2Bucket>(env, BLOB_BINDING, "R2")));

const decodeCredentials = Schema.decodeUnknownEffect(R2S3Credentials);

/**
 * R2's own upload URLs, when the deploy gave the bucket an S3 API token
 * (`directUploads`): `BUCKET_<NAME>_S3`, the JSON `R2.S3Credentials` makes.
 */
const withUploads = (blob: BlobShape, env: WorkerEnv, name: string): BlobShape => {
	const token = env[bucketUploadsBinding(bucketBinding(name))];
	if (token === undefined) return blob;
	return {
		...blob,
		presignPut: (key, upload) =>
			Effect.try(() => (typeof token === "string" ? JSON.parse(token) : token)).pipe(
				Effect.flatMap(decodeCredentials),
				Effect.flatMap((credentials) => presignR2Put(credentials, key, upload)),
				Effect.mapError((cause) => new BlobError({ operation: "put", key, cause })),
			),
	};
};

/**
 * `Bucket` on R2: each bucket Resource has a binding `BUCKET_<NAME>`, and
 * one with `directUploads` its S3 API token too.
 */
export const bucketLayer = (env: WorkerEnv): Layer.Layer<Bucket> =>
	Layer.succeed(Bucket, {
		open: (name) =>
			withUploads(
				r2(() => binding<R2Bucket>(env, bucketBinding(name), "R2")),
				env,
				name,
			),
	});

/** Cloudflare Queues holds a message for at most 12 hours before delivering it. */
export const MAX_DELAY_MILLIS = 43_200_000;

/**
 * `Queue` on Cloudflare Queues: each queue Resource has a producer binding
 * `QUEUE_<NAME>`. A body is sent as JSON, the binding's default. A longer
 * delay than Queues holds fails for a plain message; a Job is delayed again
 * until it is due.
 */
export const queueLayer = (env: WorkerEnv): Layer.Layer<Queue> =>
	Layer.succeed(Queue, {
		maxDelay: MAX_DELAY_MILLIS,
		send: (name, body, options) =>
			Effect.gen(function* () {
				const json = yield* encodeBody(name, body);
				const delay = Math.ceil((yield* delayMillis(name, options, MAX_DELAY_MILLIS)) / 1000);
				yield* Effect.tryPromise({
					try: () =>
						binding<globalThis.Queue>(env, queueBinding(name), "Queues").send(
							JSON.parse(json),
							options?.delay === undefined ? undefined : { delaySeconds: delay },
						),
					catch: (cause) =>
						new QueueError({ queue: name, message: "The message wasn't sent", cause }),
				});
			}),
	});
