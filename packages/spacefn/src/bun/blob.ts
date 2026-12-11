import { createHash } from "node:crypto";
import {
	type FileHandle,
	mkdir,
	open,
	readdir,
	readFile,
	rename,
	rm,
	stat,
} from "node:fs/promises";
import { join } from "node:path";

import { Clock, type Config, type Context, Effect, Layer, Option, Stream } from "effect";
import { Blob, BlobError, Bucket, type BlobObject, type BlobShape, type OpenedBlob } from "spacefn";

import { dataDir } from "./db.ts";
import { S3_NATIVE, s3Blob, s3Client, s3Config, type S3Native } from "./s3.ts";

/** An object: a line of JSON (its key, content type and upload time), then its bytes. */
const OBJECT = ".obj";
/** The two files an object was before: its bytes, and its content type. Still read. */
const OLD_DATA = ".blob";
const OLD_META = ".json";
/** File names stop at 255 bytes on most file systems; a longer escaped key is named by its hash. */
const NAME_MAX = 200;
/** Never an escaped key: `%` is always followed by two hex digits there. */
const HASHED = "%long-";
/** A write that died leaves its temporary file; older than this, it is removed. */
const STALE_MILLIS = 60 * 60_000;

interface Meta {
	readonly key?: string;
	readonly contentType?: string | undefined;
	readonly uploadedAt: number;
}

/** The first line of an open file, read a block at a time: the object can be large. */
const lineOf = async (handle: FileHandle): Promise<Buffer | undefined> => {
	const chunks: Buffer[] = [];
	const block = Buffer.alloc(4096);
	for (let position = 0; ;) {
		const { bytesRead } = await handle.read(block, 0, block.length, position);
		if (bytesRead === 0) return undefined;
		const end = block.subarray(0, bytesRead).indexOf(10);
		chunks.push(Buffer.from(block.subarray(0, end === -1 ? bytesRead : end)));
		if (end !== -1) return Buffer.concat(chunks);
		position += bytesRead;
	}
};

/** The first line of an object's file. */
const firstLine = async (file: string): Promise<string | undefined> => {
	const handle = await open(file, "r").catch(() => undefined);
	if (!handle) return undefined;
	try {
		return (await lineOf(handle))?.toString("utf8");
	} finally {
		await handle.close();
	}
};

const isMissing = (error: unknown) => (error as { code?: unknown })?.code === "ENOENT";

const nameOf = (key: string) => {
	const escaped = encodeURIComponent(key);
	return escaped.length <= NAME_MAX
		? escaped
		: HASHED + createHash("sha256").update(key).digest("hex");
};

/**
 * Objects in the directory `root`. Each object is one file named by its
 * escaped key, so keys can't reach outside the directory. It is written
 * beside and renamed into place, so a reader sees the old object or the new
 * one, bytes and content type together, never half an upload.
 */
const blobAt = (root: string): BlobShape => {
	const path = (key: string, suffix: string) => join(root, nameOf(key) + suffix);
	const attempt = <A>(operation: BlobError["operation"], key: string, run: () => Promise<A>) =>
		Effect.tryPromise({ try: run, catch: (cause) => new BlobError({ operation, key, cause }) });
	let swept = 0;
	/** Removes what writes that died left behind, at most once per {@link STALE_MILLIS}. */
	const sweep = async (now: number) => {
		if (now - swept < STALE_MILLIS) return;
		swept = now;
		for (const file of await readdir(root)) {
			if (!file.endsWith(".tmp")) continue;
			const info = await stat(join(root, file)).catch(() => undefined);
			if (info && now - info.mtimeMs > STALE_MILLIS) await rm(join(root, file), { force: true });
		}
	};
	const read = async (key: string): Promise<{ meta: Meta; body: Uint8Array } | undefined> => {
		try {
			const bytes = await readFile(path(key, OBJECT));
			const line = bytes.indexOf(10);
			return {
				meta: JSON.parse(bytes.subarray(0, line).toString("utf8")) as Meta,
				body: new Uint8Array(
					bytes.buffer,
					bytes.byteOffset + line + 1,
					bytes.byteLength - line - 1,
				),
			};
		} catch (error) {
			if (!isMissing(error)) throw error;
		}
		try {
			const [bytes, meta] = await Promise.all([
				readFile(path(key, OLD_DATA)),
				readFile(path(key, OLD_META), "utf8").then((text) => JSON.parse(text) as Meta),
			]);
			return { meta, body: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) };
		} catch (error) {
			if (isMissing(error)) return undefined;
			throw error;
		}
	};
	const removeOld = async (key: string) => {
		await rm(path(key, OLD_DATA), { force: true });
		await rm(path(key, OLD_META), { force: true });
	};
	/**
	 * The object's file opened at its bytes, with its meta line. The stream
	 * reads from this handle, so an object replaced meanwhile doesn't mix in.
	 */
	const openObject = async (key: string) => {
		const handle = await open(path(key, OBJECT), "r").catch((error) => {
			if (isMissing(error)) return undefined;
			throw error;
		});
		if (!handle) return undefined;
		try {
			const line = await lineOf(handle);
			if (!line) throw new Error(`The object ${key} has no meta line`);
			const { size } = await handle.stat();
			return {
				handle,
				meta: JSON.parse(line.toString("utf8")) as Meta,
				start: line.length + 1,
				size,
			};
		} catch (error) {
			await handle.close();
			throw error;
		}
	};
	/** Writes `meta` then `body` beside the object, then renames it into place. */
	const write = (key: string, meta: Meta, body: Stream.Stream<Uint8Array, BlobError>) => {
		const file = path(key, OBJECT);
		const temp = `${file.slice(0, -OBJECT.length)}.${crypto.randomUUID()}.tmp`;
		return Effect.acquireUseRelease(
			attempt("put", key, async () => {
				await mkdir(root, { recursive: true });
				const handle = await open(temp, "w");
				await handle.write(`${JSON.stringify(meta)}\n`);
				return handle;
			}),
			(handle) =>
				Stream.runForEach(body, (chunk) => attempt("put", key, () => handle.write(chunk))),
			(handle, exit) =>
				Effect.promise(async () => {
					await handle.close().catch(() => {});
					if (exit._tag === "Failure") await rm(temp, { force: true }).catch(() => {});
				}),
		).pipe(
			Effect.andThen(
				attempt("put", key, async () => {
					await rename(temp, file);
					await removeOld(key);
					await sweep(meta.uploadedAt).catch(() => {});
				}),
			),
		);
	};
	return {
		put: (key, body, options) =>
			Effect.gen(function* () {
				yield* Blob.checkKey(key);
				const now = yield* Clock.currentTimeMillis;
				const meta: Meta = { key, contentType: options?.contentType, uploadedAt: now };
				yield* write(
					key,
					meta,
					Stream.isStream(body)
						? Blob.sizedStream(key, body, options)
						: Stream.succeed(typeof body === "string" ? new TextEncoder().encode(body) : body),
				);
			}),
		open: (key) =>
			Effect.gen(function* () {
				const opened = yield* attempt("get", key, () => openObject(key));
				if (!opened) {
					// An object in the old two-file layout is small enough to read whole.
					const old = yield* attempt("get", key, () => read(key));
					return Option.map(Option.fromNullishOr(old), (found): OpenedBlob => ({
						key,
						stream: Stream.succeed(found.body),
						size: found.body.byteLength,
						contentType: found.meta.contentType,
						uploadedAt: new Date(found.meta.uploadedAt),
					}));
				}
				const { handle, meta, start, size } = opened;
				return Option.some<OpenedBlob>({
					key,
					stream: Stream.fromAsyncIterable(
						handle.createReadStream({ start, autoClose: true }),
						(cause) => new BlobError({ operation: "get", key, cause }),
					).pipe(
						Stream.map(
							(chunk: Buffer) => new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength),
						),
						Stream.ensuring(Effect.promise(() => handle.close().catch(() => {}))),
					),
					size: size - start,
					contentType: meta.contentType,
					uploadedAt: new Date(meta.uploadedAt),
				});
			}),
		get: (key) =>
			attempt("get", key, async (): Promise<Option.Option<BlobObject>> => {
				const found = await read(key);
				if (!found) return Option.none();
				return Option.some({
					key,
					body: found.body,
					size: found.body.byteLength,
					contentType: found.meta.contentType,
					uploadedAt: new Date(found.meta.uploadedAt),
				});
			}),
		delete: (key) =>
			attempt("delete", key, async () => {
				await rm(path(key, OBJECT), { force: true });
				await removeOld(key);
			}),
		// Reads the whole directory: fine for what one server's disk holds, not for millions of objects.
		list: (options) =>
			attempt("list", options?.prefix ?? "", async () => {
				const files = await readdir(root).catch((error) => {
					if (isMissing(error)) return [];
					throw error;
				});
				const keys = new Set<string>();
				for (const file of files) {
					const suffix = [OBJECT, OLD_DATA].find((ending) => file.endsWith(ending));
					if (!suffix) continue;
					const name = file.slice(0, -suffix.length);
					if (!name.startsWith(HASHED)) keys.add(decodeURIComponent(name));
					else {
						// A hashed name doesn't say its key; the object's first line does.
						const line = await firstLine(join(root, file));
						const key = line === undefined ? undefined : (JSON.parse(line) as Meta).key;
						if (key !== undefined) keys.add(key);
					}
				}
				const sorted = [...keys].filter((key) => key.startsWith(options?.prefix ?? "")).sort();
				return sorted.slice(0, Blob.listLimit(options));
			}),
	};
};

/** Laravel Cloud deletes `.html` objects from its buckets, so none is stored, here or there. */
const HTML = /\.html?$/i;

const htmlRefused = (key: string) =>
	new BlobError({
		operation: "put",
		key,
		cause: new Error(`${key}: an object key can't end in .html, which Laravel Cloud deletes`),
	});

/** `blob`, refusing a key that ends in `.html`. */
const refuseHtml = <B extends BlobShape>(blob: B): B => ({
	...blob,
	put: (key, body, options) =>
		HTML.test(key) ? Effect.fail(htmlRefused(key)) : blob.put(key, body, options),
	...(blob.presignPut && {
		presignPut: (key: string, upload: Parameters<NonNullable<BlobShape["presignPut"]>>[1]) =>
			HTML.test(key) ? Effect.fail(htmlRefused(key)) : blob.presignPut!(key, upload),
	}),
});

/** Opens a store at `place` (a bucket's name, or the Blob's): in `AWS_BUCKET` when it is set, else on disk at `dir`. */
const stores = (dir: (data: string) => string, prefixOf: (place: string) => string) =>
	Effect.gen(function* () {
		const target = yield* s3Config;
		if (Option.isSome(target)) {
			const client = s3Client(target.value);
			return (place: string) => refuseHtml(s3Blob(client, target.value, prefixOf(place)));
		}
		const root = dir(yield* dataDir);
		return (place: string) => refuseHtml(blobAt(place === "" ? root : `${root}/${place}`));
	});

/**
 * Blob: under `_blob/` in `AWS_BUCKET` when it is set, else in a directory,
 * `<SPACE_DATA_DIR>/blob` unless `dir` is given (which means disk).
 */
export const blobLayer = (dir?: string): Layer.Layer<Blob, Config.ConfigError> =>
	Layer.effect(
		Blob,
		dir === undefined
			? Effect.map(
					stores(
						(data) => `${data}/blob`,
						() => "_blob/",
					),
					(open) => open(""),
				)
			: Effect.succeed(refuseHtml(blobAt(dir))),
	);

/**
 * Bucket: each bucket under `<name>/` in `AWS_BUCKET` when it is set (one
 * Laravel Cloud bucket holds them all), else in directories,
 * `<SPACE_DATA_DIR>/buckets/<name>` unless `dir` is given (which means disk).
 */
export const bucketLayer = (dir?: string): Layer.Layer<Bucket, Config.ConfigError> =>
	Layer.effect(
		Bucket,
		Effect.map(
			dir === undefined
				? stores(
						(data) => `${data}/buckets`,
						(name) => `${name}/`,
					)
				: Effect.succeed((name: string) => refuseHtml(blobAt(`${dir}/${name}`))),
			(open) => ({ open }),
		),
	);

/**
 * `bucket`'s **Native client**, Bun's `S3Client` with the prefix its keys
 * start with, or `None` when the bucket is on disk. Not portable: Cloudflare has no `S3Client`.
 *
 * ```ts
 * const s3 = yield* bucketS3(Uploads);
 * if (Option.isSome(s3)) yield* Effect.promise(() => s3.value.client.file(`${s3.value.prefix}a.txt`).exists());
 * ```
 */
export const bucketS3 = <I>(
	bucket: Context.Service<I, BlobShape>,
): Effect.Effect<Option.Option<S3Native>, never, I> =>
	bucket.use((blob) =>
		Effect.succeed(
			Option.fromNullishOr((blob as Partial<Record<typeof S3_NATIVE, S3Native>>)[S3_NATIVE]),
		),
	);
