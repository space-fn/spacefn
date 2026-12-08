import * as Credentials from "@distilled.cloud/aws/Credentials";
import * as DynamoDB from "@distilled.cloud/aws/dynamodb";
import * as Presign from "@distilled.cloud/aws/Presign";
import * as Region from "@distilled.cloud/aws/Region";
import * as S3 from "@distilled.cloud/aws/s3";
import * as SQS from "@distilled.cloud/aws/sqs";
import { Clock, Config, type Context, Effect, Layer, Option, Predicate, Stream } from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";
import {
	Blob,
	BlobError,
	Bucket,
	Kv,
	KvError,
	Queue,
	QueueError,
	RateLimiterError,
	type BlobObject,
	type BlobShape,
	type OpenedBlob,
} from "spacefn";
import {
	bucketBinding,
	delayMillis,
	encodeBody,
	queueBinding,
	RateLimiter,
} from "spacefn/internal/runtime";

/** The Lambda's own credentials and region, from its environment, and fetch to reach AWS. */
export const clients = Layer.mergeAll(
	Credentials.fromEnv(),
	Region.fromEnv(),
	FetchHttpClient.layer,
);

export type Clients = Credentials.Credentials | Region.Region | HttpClient.HttpClient;

/** The DynamoDB table behind Kv, RateLimiter and Lock. */
export const KV_TABLE_VAR = "SPACE_KV_TABLE";
/** The S3 bucket behind Blob. */
export const BLOB_BUCKET_VAR = "SPACE_BLOB_BUCKET";

type Attribute = DynamoDB.AttributeValue | undefined;
const text = (attribute: Attribute) =>
	attribute && "S" in attribute ? (attribute.S as string) : undefined;
const number = (attribute: Attribute) =>
	attribute && "N" in attribute ? Number(attribute.N) : undefined;

const RATE = "rate:";
/** Where Locks live in the table; their keys come with it, `lock:<name>[:<key>]`. */
export const LOCK = "lock:";
const ESCAPED = "kv:";
/**
 * The item of a Kv key. The rate limiter's counters and the Locks live in the
 * same table under `rate:` and `lock:`, so a Kv key that starts like one (or
 * like an escaped key) is stored behind `kv:`, and no Kv key can read or
 * overwrite them.
 */
const kvItem = (key: string) =>
	key.startsWith(RATE) || key.startsWith(LOCK) || key.startsWith(ESCAPED) ? ESCAPED + key : key;

/**
 * Kv on a DynamoDB table keyed by `k`: the value is `v`, its expiry `exp` in
 * epoch seconds, which is also the table's TTL attribute. DynamoDB deletes
 * expired items late, so a read checks `exp` itself.
 */
export const kvLayer = Layer.effect(
	Kv,
	Effect.gen(function* () {
		const table = yield* Config.String(KV_TABLE_VAR);
		const context = yield* Effect.context<Clients>();
		const fail = (operation: KvError["operation"], key: string) => (cause: unknown) =>
			new KvError({ operation, key, cause });
		return {
			get: (key) =>
				Effect.gen(function* () {
					const { Item } = yield* DynamoDB.getItem({
						TableName: table,
						Key: { k: { S: kvItem(key) } },
						ConsistentRead: true,
					});
					const value = text(Item?.v);
					const expires = number(Item?.exp);
					if (value === undefined) return Option.none();
					const now = yield* Clock.currentTimeMillis;
					return expires !== undefined && expires * 1000 <= now
						? Option.none()
						: Option.some(value);
				}).pipe(Effect.mapError(fail("get", key)), Effect.provide(context)),
			set: (key, value, options) =>
				Effect.gen(function* () {
					const ttl = yield* Kv.ttlMillis(key, options);
					const now = yield* Clock.currentTimeMillis;
					const item: Record<string, DynamoDB.AttributeValue> = {
						k: { S: kvItem(key) },
						v: { S: value },
					};
					if (ttl !== undefined) item.exp = { N: String(Math.ceil((now + ttl) / 1000)) };
					yield* DynamoDB.putItem({ TableName: table, Item: item });
				}).pipe(
					Effect.mapError((cause) => (cause instanceof KvError ? cause : fail("set", key)(cause))),
					Effect.provide(context),
				),
			delete: (key) =>
				DynamoDB.deleteItem({ TableName: table, Key: { k: { S: kvItem(key) } } }).pipe(
					Effect.asVoid,
					Effect.mapError(fail("delete", key)),
					Effect.provide(context),
				),
		};
	}),
);

/**
 * Fixed windows on the Kv table: one item per key and window, counted with an
 * atomic `ADD`, so every Lambda instance agrees. It expires with its window.
 */
export const rateLimiterLayer = Layer.effect(
	RateLimiter,
	Effect.gen(function* () {
		const table = yield* Config.String(KV_TABLE_VAR);
		const context = yield* Effect.context<Clients>();
		return {
			hit: (key, windowMillis) =>
				Effect.gen(function* () {
					const now = yield* Clock.currentTimeMillis;
					const start = now - (now % windowMillis);
					const resetAt = start + windowMillis;
					const { Attributes } = yield* DynamoDB.updateItem({
						TableName: table,
						Key: { k: { S: `${RATE}${key}:${start}` } },
						UpdateExpression: "ADD c :one SET exp = if_not_exists(exp, :exp)",
						ExpressionAttributeValues: {
							":one": { N: "1" },
							":exp": { N: String(Math.ceil(resetAt / 1000)) },
						},
						ReturnValues: "UPDATED_NEW",
					});
					return { count: number(Attributes?.c) ?? 1, resetAt };
				}).pipe(
					Effect.mapError((cause) => new RateLimiterError({ key, cause })),
					Effect.provide(context),
				),
		};
	}),
);

const bytesOf = (stream: Stream.Stream<Uint8Array, Error>) =>
	// Joined once at the end: copying what was read so far for each chunk is quadratic.
	Stream.runCollect(stream).pipe(
		Effect.map((chunks) => {
			let size = 0;
			for (const chunk of chunks) size += chunk.byteLength;
			const joined = new Uint8Array(size);
			let offset = 0;
			for (const chunk of chunks) {
				joined.set(chunk, offset);
				offset += chunk.byteLength;
			}
			return joined;
		}),
	);

/**
 * The size of each part of a multipart upload, and the size above which a
 * stream goes up in parts: S3 takes at most 10,000 parts, so large objects
 * get larger parts. Only one part is held in memory at a time.
 */
export const partSize = (size: number) => Math.max(PART_SIZE, Math.ceil(size / 10_000));
export const PART_SIZE = 8 * 1024 * 1024;

/** `stream` as parts of `size` bytes, the last one shorter. */
const parts = <E>(stream: Stream.Stream<Uint8Array, E>, size: number) =>
	Stream.suspend(() => {
		let buffered: Uint8Array[] = [];
		let length = 0;
		const take = () => {
			const part = new Uint8Array(size);
			let offset = 0;
			while (offset < size) {
				const chunk = buffered[0]!;
				const used = Math.min(chunk.byteLength, size - offset);
				part.set(chunk.subarray(0, used), offset);
				offset += used;
				if (used === chunk.byteLength) buffered.shift();
				else buffered[0] = chunk.subarray(used);
			}
			length -= size;
			return part;
		};
		return stream.pipe(
			Stream.map((chunk: Uint8Array) => {
				buffered.push(chunk);
				length += chunk.byteLength;
				const full: Uint8Array[] = [];
				while (length >= size) full.push(take());
				return full;
			}),
			Stream.flattenIterable,
			Stream.concat(
				Stream.suspend(() => {
					if (length === 0) return Stream.empty;
					const rest = new Uint8Array(length);
					let offset = 0;
					for (const chunk of buffered) {
						rest.set(chunk, offset);
						offset += chunk.byteLength;
					}
					buffered = [];
					return Stream.succeed(rest);
				}),
			),
		);
	});

/** The objects of the S3 bucket `bucket`. */
const blobAt = (bucket: string, context: Context.Context<Clients>): BlobShape => {
	const fail = (operation: BlobError["operation"], key: string) => (cause: unknown) =>
		cause instanceof BlobError ? cause : new BlobError({ operation, key, cause });
	const typed = (contentType: string | undefined) =>
		contentType ? { ContentType: contentType } : {};
	/** A large stream in parts of a multipart upload, aborted if any part fails. */
	const multipart = (
		key: string,
		stream: Stream.Stream<Uint8Array, BlobError>,
		size: number,
		contentType: string | undefined,
	) =>
		Effect.gen(function* () {
			const { UploadId } = yield* S3.createMultipartUpload({
				Bucket: bucket,
				Key: key,
				...typed(contentType),
			});
			if (!UploadId) return yield* Effect.fail(new Error("S3 started no multipart upload"));
			const upload = { Bucket: bucket, Key: key, UploadId };
			yield* Effect.gen(function* () {
				const done: { PartNumber: number; ETag: string | undefined }[] = [];
				yield* Stream.runForEach(parts(stream, partSize(size)), (part) =>
					Effect.map(
						S3.uploadPart({
							...upload,
							PartNumber: done.length + 1,
							Body: part,
							ContentLength: part.byteLength,
						}),
						({ ETag }) => void done.push({ PartNumber: done.length + 1, ETag }),
					),
				);
				yield* S3.completeMultipartUpload({ ...upload, MultipartUpload: { Parts: done } });
			}).pipe(Effect.onError(() => S3.abortMultipartUpload(upload).pipe(Effect.ignore)));
		});
	return {
		put: (key, body, options) =>
			Effect.gen(function* () {
				yield* Blob.checkKey(key);
				if (Stream.isStream(body)) {
					const stream = Blob.sizedStream(key, body, options);
					const size = options?.size ?? 0;
					if (size > PART_SIZE) return yield* multipart(key, stream, size, options?.contentType);
					body = yield* Blob.bytesOf(key, body, options);
				}
				yield* S3.putObject({
					Bucket: bucket,
					Key: key,
					Body: body,
					...typed(options?.contentType),
				});
			}).pipe(Effect.mapError(fail("put", key)), Effect.provide(context)),
		open: (key) =>
			Effect.gen(function* () {
				const found = yield* S3.getObject({ Bucket: bucket, Key: key }).pipe(
					Effect.map(Option.some),
					Effect.catchIf(
						(error) => Predicate.isTagged(error, "NoSuchKey"),
						() => Effect.succeed(Option.none()),
					),
				);
				return Option.map(found, (object): OpenedBlob => ({
					key,
					stream: object.Body
						? object.Body.pipe(
								Stream.mapError((cause) => new BlobError({ operation: "get", key, cause })),
							)
						: Stream.empty,
					size: object.ContentLength ?? 0,
					contentType: object.ContentType,
					uploadedAt: object.LastModified ?? new Date(0),
				}));
			}).pipe(Effect.mapError(fail("get", key)), Effect.provide(context)),
		get: (key) =>
			Effect.gen(function* () {
				const found = yield* S3.getObject({ Bucket: bucket, Key: key }).pipe(
					Effect.map(Option.some),
					Effect.catchIf(
						(error) => Predicate.isTagged(error, "NoSuchKey"),
						() => Effect.succeed(Option.none()),
					),
				);
				if (Option.isNone(found)) return Option.none<BlobObject>();
				const object = found.value;
				const body = object.Body ? yield* bytesOf(object.Body) : new Uint8Array(0);
				return Option.some<BlobObject>({
					key,
					body,
					size: body.byteLength,
					contentType: object.ContentType,
					uploadedAt: object.LastModified ?? new Date(0),
				});
			}).pipe(Effect.mapError(fail("get", key)), Effect.provide(context)),
		delete: (key) =>
			S3.deleteObject({ Bucket: bucket, Key: key }).pipe(
				Effect.asVoid,
				Effect.mapError(fail("delete", key)),
				Effect.provide(context),
			),
		list: (options) =>
			Effect.gen(function* () {
				const keys: string[] = [];
				const limit = Blob.listLimit(options);
				if (limit === 0) return keys;
				let token: string | undefined;
				do {
					const page = yield* S3.listObjectsV2({
						Bucket: bucket,
						...(options?.prefix ? { Prefix: options.prefix } : {}),
						...(token ? { ContinuationToken: token } : {}),
						...(Number.isFinite(limit) ? { MaxKeys: Math.min(1000, limit - keys.length) } : {}),
					});
					for (const object of page.Contents ?? []) if (object.Key) keys.push(object.Key);
					token = page.IsTruncated ? page.NextContinuationToken : undefined;
				} while (token && keys.length < limit);
				return keys.slice(0, limit);
			}).pipe(Effect.mapError(fail("list", options?.prefix ?? "")), Effect.provide(context)),
		presignGet: (key, expiresIn) =>
			Presign.presignS3Url({ method: "GET", bucket, key, expiresIn }).pipe(
				Effect.mapError(fail("get", key)),
				Effect.provide(context),
			),
		presignPut: (key, { contentType, size, expiresIn }) =>
			Presign.presignRequest(
				S3.putObject,
				{ Bucket: bucket, Key: key, ContentType: contentType, ContentLength: size },
				{ expiresIn },
			).pipe(
				Effect.map(({ url }) => ({
					url,
					headers: { "content-type": contentType, "content-length": String(size) },
				})),
				Effect.mapError(fail("put", key)),
				Effect.provide(context),
			),
	};
};

/** Blob on the App's S3 bucket. */
export const blobLayer = Layer.effect(
	Blob,
	Effect.gen(function* () {
		const bucket = yield* Config.String(BLOB_BUCKET_VAR);
		return blobAt(bucket, yield* Effect.context<Clients>());
	}),
);

/** Each bucket Resource is an S3 bucket, named by its binding, e.g. `BUCKET_UPLOADS`. */
export const bucketLayer = Layer.effect(
	Bucket,
	Effect.gen(function* () {
		const context = yield* Effect.context<Clients>();
		const opened = new Map<string, BlobShape>();
		return {
			open: (name) => {
				const existing = opened.get(name);
				if (existing) return existing;
				const binding = bucketBinding(name);
				const bucket = process.env[binding];
				if (!bucket)
					throw new Error(`Bucket ${name}: ${binding} isn't set. Does the App list it in uses?`);
				const created = blobAt(bucket, context);
				opened.set(name, created);
				return created;
			},
		};
	}),
);

/** SQS holds a message for at most 15 minutes before delivering it. */
const MAX_DELAY_MILLIS = 900_000;

/**
 * Queue on SQS: each queue's URL is in its binding, e.g. `QUEUE_EMAILS`. A
 * body is JSON text, as on the other Platforms. A longer delay than SQS holds
 * fails for a plain message; a Job is delayed again until it is due.
 */
export const queueLayer = Layer.effect(
	Queue,
	Effect.gen(function* () {
		const context = yield* Effect.context<Clients>();
		return {
			maxDelay: MAX_DELAY_MILLIS,
			send: (queue, body, options) =>
				Effect.gen(function* () {
					const url = yield* Config.String(queueBinding(queue)).pipe(
						Effect.mapError(
							(cause) =>
								new QueueError({ queue, message: `${queueBinding(queue)} isn't set`, cause }),
						),
					);
					const message = yield* encodeBody(queue, body);
					const delay = Math.ceil((yield* delayMillis(queue, options, MAX_DELAY_MILLIS)) / 1000);
					yield* SQS.sendMessage({
						QueueUrl: url,
						MessageBody: message,
						...(delay > 0 ? { DelaySeconds: delay } : {}),
					}).pipe(
						Effect.mapError(
							(cause) => new QueueError({ queue, message: "The message wasn't sent", cause }),
						),
					);
				}).pipe(Effect.provide(context)),
		};
	}),
);
