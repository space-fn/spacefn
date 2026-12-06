import { createHash } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { Clock, type Config, Effect, Layer, Option } from "effect";
import { Blob, BlobError, Bucket, type BlobObject, type BlobShape } from "spacefn";

import { dataDir } from "./db.ts";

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

/** The first line of an object's file, read a block at a time: the object can be large. */
const firstLine = async (file: string): Promise<string | undefined> => {
	const handle = await open(file, "r").catch(() => undefined);
	if (!handle) return undefined;
	try {
		const chunks: Buffer[] = [];
		const block = Buffer.alloc(4096);
		for (let position = 0; ;) {
			const { bytesRead } = await handle.read(block, 0, block.length, position);
			if (bytesRead === 0) return undefined;
			const end = block.subarray(0, bytesRead).indexOf(10);
			chunks.push(Buffer.from(block.subarray(0, end === -1 ? bytesRead : end)));
			if (end !== -1) return Buffer.concat(chunks).toString("utf8");
			position += bytesRead;
		}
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
	return {
		put: (key, body, options) =>
			Effect.gen(function* () {
				yield* Blob.checkKey(key);
				const now = yield* Clock.currentTimeMillis;
				const meta: Meta = { key, contentType: options?.contentType, uploadedAt: now };
				yield* attempt("put", key, async () => {
					await mkdir(root, { recursive: true });
					const file = path(key, OBJECT);
					const temp = `${file.slice(0, -OBJECT.length)}.${crypto.randomUUID()}.tmp`;
					await writeFile(
						temp,
						Buffer.concat([Buffer.from(`${JSON.stringify(meta)}\n`), Buffer.from(body)]),
					);
					await rename(temp, file);
					await removeOld(key);
					await sweep(now).catch(() => {});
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

/** Blob in a directory, `<SPACE_DATA_DIR>/blob` unless `dir` is given. */
export const blobLayer = (dir?: string): Layer.Layer<Blob, Config.ConfigError> =>
	Layer.effect(
		Blob,
		Effect.map(dataDir, (data) => blobAt(dir ?? `${data}/blob`)),
	);

/** Bucket in directories, `<SPACE_DATA_DIR>/buckets/<name>` unless `dir` is given. */
export const bucketLayer = (dir?: string): Layer.Layer<Bucket, Config.ConfigError> =>
	Layer.effect(
		Bucket,
		Effect.map(dataDir, (data) => ({
			open: (name: string) => blobAt(`${dir ?? `${data}/buckets`}/${name}`),
		})),
	);
