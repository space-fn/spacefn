import { Clock, Context, Effect, Layer, Option, Schema, Stream } from "effect";
import { HttpServerResponse } from "effect/http";

export class BlobError extends Schema.TaggedError<BlobError>()("BlobError", {
	operation: Schema.Literals(["get", "put", "delete", "list"]),
	key: Schema.String,
	cause: Schema.optional(Schema.Defect()),
}) {}

export interface BlobObject {
	readonly key: string;
	readonly body: Uint8Array;
	readonly size: number;
	readonly contentType: string | undefined;
	readonly uploadedAt: Date;
}

/**
 * An object opened for reading: its bytes come as a stream, read once, so a
 * large object is never held in memory. `size` is known before it is read.
 */
export interface OpenedBlob {
	readonly key: string;
	readonly stream: Stream.Stream<Uint8Array, BlobError>;
	readonly size: number;
	readonly contentType: string | undefined;
	readonly uploadedAt: Date;
}

export interface BlobPutOptions {
	readonly contentType?: string;
}

/** Options for a `put` from a stream: its length, which every store needs up front. */
export interface BlobStreamPutOptions extends BlobPutOptions {
	/** The stream's length in bytes. A stream that ends short of it, or runs past it, fails the put. */
	readonly size: number;
}

/** What a driver's `put` takes: bytes, text, or a stream with its `size` in the options. */
export type BlobBody = Uint8Array | string | Stream.Stream<Uint8Array, unknown>;

/** `put` for callers: a stream needs its `size`. */
export interface BlobPut<R = never> {
	(
		key: string,
		body: Uint8Array | string,
		options?: BlobPutOptions,
	): Effect.Effect<void, BlobError, R>;
	(
		key: string,
		body: Stream.Stream<Uint8Array, unknown>,
		options: BlobStreamPutOptions,
	): Effect.Effect<void, BlobError, R>;
}

export interface BlobListOptions {
	/** Only keys starting with this. */
	readonly prefix?: string;
	/** At most this many keys, in key order. */
	readonly limit?: number;
}

export interface BlobShape {
	/** A stream body comes with its `size` in the options: {@link BlobPut} checks that for callers. */
	readonly put: (
		key: string,
		body: BlobBody,
		options?: BlobPutOptions & { readonly size?: number },
	) => Effect.Effect<void, BlobError>;
	/** The whole object in memory. */
	readonly get: (key: string) => Effect.Effect<Option.Option<BlobObject>, BlobError>;
	/** The object as a stream, for large ones and for serving them. */
	readonly open: (key: string) => Effect.Effect<Option.Option<OpenedBlob>, BlobError>;
	readonly delete: (key: string) => Effect.Effect<void, BlobError>;
	readonly list: (options?: BlobListOptions) => Effect.Effect<ReadonlyArray<string>, BlobError>;
	/**
	 * For drivers whose store serves objects itself (S3): a URL that reads
	 * `key` for `expiresIn` seconds. The App's blob route redirects to it
	 * instead of streaming the object through the App.
	 */
	readonly presignGet?: (key: string, expiresIn: number) => Effect.Effect<string, BlobError>;
	/**
	 * For drivers whose store takes uploads itself (S3, R2): a PUT the browser
	 * sends straight to the store, for `expiresIn` seconds, with this type and
	 * size signed in. Without it, `presignUpload` points at the App's own route.
	 */
	readonly presignPut?: (
		key: string,
		upload: BlobUpload & { readonly expiresIn: number },
	) => Effect.Effect<PresignedUpload, BlobError>;
}

/** What a direct upload must send: its type and its size in bytes. */
export interface BlobUpload {
	readonly contentType: string;
	readonly size: number;
}

/** A PUT the browser sends the file to: `fetch(url, { method: "PUT", headers, body: file })`. */
export interface PresignedUpload {
	readonly url: string;
	/** The headers it must send, as signed: `content-type` and `content-length`. */
	readonly headers: Readonly<Record<string, string>>;
}

export interface BlobDownloadOptions {
	/** The name the browser saves it under. Without it, the last part of the key. */
	readonly filename?: string;
	/**
	 * Show it in the page instead of saving it. Only images, audio, video, PDF
	 * and plain text are ever shown: anything else is still a download.
	 */
	readonly inline?: boolean;
}

/** The types a browser may show: none of them runs script in the App's origin. */
const INLINE_TYPES =
	/^(?:image\/(?:png|jpeg|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)|audio\/[\w.+-]+|video\/[\w.+-]+|application\/pdf|text\/plain)$/;
/** HTML, SVG, XML and scripts: stored by a user, they would run as the App's own pages. */
const ACTIVE_TYPES =
	/html|svg|xml|javascript|ecmascript|x-shockwave-flash|postscript|cache-manifest/;

/**
 * The response that serves a stored object to a browser without letting it
 * run. The object is a download (`Content-Disposition: attachment`) unless
 * `inline` asks to show it and its type is one a browser only displays; HTML,
 * SVG, XML and scripts are sent as `application/octet-stream`; and a sandbox
 * policy keeps whatever is shown from running script.
 */
export const download = (
	object: BlobObject | OpenedBlob,
	options: BlobDownloadOptions = {},
): HttpServerResponse.HttpServerResponse => {
	const stored = (object.contentType ?? "").split(";")[0]!.trim().toLowerCase();
	const active = stored === "" || ACTIVE_TYPES.test(stored);
	const inline = options.inline === true && !active && INLINE_TYPES.test(stored);
	const name = (options.filename ?? object.key.split("/").pop() ?? "")
		// oxlint-disable-next-line no-control-regex -- control characters are what it strips.
		.replace(/[\u0000-\u001f\u007f"\\/]/g, "_")
		.trim();
	const filename = name === "" ? "download" : name;
	const ascii = filename.replace(/[^\x20-\x7e]/g, "_");
	const response = {
		contentType: active ? "application/octet-stream" : (object.contentType ?? stored),
		headers: {
			"content-disposition": `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
			"content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
			"x-content-type-options": "nosniff",
		},
	};
	return "stream" in object
		? HttpServerResponse.stream(object.stream, { ...response, contentLength: object.size })
		: HttpServerResponse.uint8Array(object.body, response);
};

/** A stream body's chunks, failing the put when they don't add up to `size`. */
const sized = (
	key: string,
	stream: Stream.Stream<Uint8Array, unknown>,
	size: number,
): Stream.Stream<Uint8Array, BlobError> => {
	const wrong = (message: string) =>
		new BlobError({ operation: "put", key, cause: new Error(message) });
	return Stream.suspend(() => {
		let read = 0;
		return stream.pipe(
			Stream.mapError((cause) =>
				cause instanceof BlobError ? cause : new BlobError({ operation: "put", key, cause }),
			),
			Stream.mapEffect((chunk) => {
				read += chunk.byteLength;
				return read > size
					? Effect.fail(wrong(`The stream ran past its size, ${size} bytes`))
					: Effect.succeed(chunk);
			}),
			Stream.concat(
				Stream.fromEffectDrain(
					Effect.suspend(() =>
						read === size
							? Effect.void
							: Effect.fail(wrong(`The stream ended at ${read} bytes, short of its size, ${size}`)),
					),
				),
			),
		);
	});
};

/** `chunks` joined into one array. */
const joined = (chunks: Iterable<Uint8Array>): Uint8Array => {
	const list = [...chunks];
	const out = new Uint8Array(list.reduce((total, chunk) => total + chunk.byteLength, 0));
	let offset = 0;
	for (const chunk of list) {
		out.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return out;
};

const encoder = new TextEncoder();

/** Objects in a Map, for tests and `Bucket.memory`. */
export const memoryBlob = (): BlobShape => {
	const objects = new Map<string, BlobObject>();
	return {
		put: (key, body, options) =>
			Effect.gen(function* () {
				yield* Blob.checkKey(key);
				// A copy, so later changes to the caller's buffer don't reach the store.
				const bytes = Stream.isStream(body)
					? yield* Blob.bytesOf(key, body, options)
					: typeof body === "string"
						? encoder.encode(body)
						: body.slice();
				const now = yield* Clock.currentTimeMillis;
				objects.set(key, {
					key,
					body: bytes,
					size: bytes.byteLength,
					contentType: options?.contentType,
					uploadedAt: new Date(now),
				});
			}),
		get: (key) => Effect.sync(() => Option.fromNullishOr(objects.get(key))),
		open: (key) =>
			Effect.sync(() =>
				Option.map(Option.fromNullishOr(objects.get(key)), (object) => ({
					key,
					stream: Stream.succeed(object.body),
					size: object.size,
					contentType: object.contentType,
					uploadedAt: object.uploadedAt,
				})),
			),
		delete: (key) => Effect.sync(() => void objects.delete(key)),
		list: (options) =>
			Effect.sync(() => {
				const keys = [...objects.keys()]
					.filter((key) => key.startsWith(options?.prefix ?? ""))
					.sort();
				return keys.slice(0, Blob.listLimit(options));
			}),
	};
};

/** Object storage for files and uploads. R2 on Cloudflare, a directory on Bun, a Map in tests. */
export class Blob extends Context.Service<Blob, BlobShape>()("spacefn/Blob") {
	/**
	 * For drivers: refuses an empty key on `put`, which the stores disagree
	 * about (R2 takes one, a file system can't).
	 */
	static readonly checkKey = (key: string): Effect.Effect<void, BlobError> =>
		key === ""
			? Effect.fail(
					new BlobError({ operation: "put", key, cause: new Error("A Blob key can't be empty") }),
				)
			: Effect.void;
	/**
	 * For drivers: how many keys `list` returns. A limit that is not a whole
	 * number above zero lists nothing, on every Platform alike.
	 */
	static readonly listLimit = (options: BlobListOptions | undefined): number => {
		if (options?.limit === undefined) return Number.POSITIVE_INFINITY;
		return options.limit >= 1 ? Math.floor(options.limit) : 0;
	};
	/**
	 * For drivers: a stream body's chunks, failing the put when they don't
	 * add up to `options.size`, or when there is no size.
	 */
	static readonly sizedStream = (
		key: string,
		stream: Stream.Stream<Uint8Array, unknown>,
		options: { readonly size?: number } | undefined,
	): Stream.Stream<Uint8Array, BlobError> =>
		options?.size === undefined || !Number.isSafeInteger(options.size) || options.size < 0
			? Stream.fail(
					new BlobError({
						operation: "put",
						key,
						cause: new Error("A stream body needs its size, in bytes"),
					}),
				)
			: sized(key, stream, options.size);
	/** For drivers: a stream body read whole, checked against `options.size`. */
	static readonly bytesOf = (
		key: string,
		stream: Stream.Stream<Uint8Array, unknown>,
		options: { readonly size?: number } | undefined,
	): Effect.Effect<Uint8Array, BlobError> =>
		Effect.map(Stream.runCollect(Blob.sizedStream(key, stream, options)), joined);
	static readonly put: BlobPut<Blob> = (
		key: string,
		body: BlobBody,
		options?: BlobPutOptions & { readonly size?: number },
	) => Blob.use((blob) => blob.put(key, body, options));
	static readonly get = (key: string): Effect.Effect<Option.Option<BlobObject>, BlobError, Blob> =>
		Blob.use((blob) => blob.get(key));
	static readonly open = (key: string): Effect.Effect<Option.Option<OpenedBlob>, BlobError, Blob> =>
		Blob.use((blob) => blob.open(key));
	static readonly delete = (key: string): Effect.Effect<void, BlobError, Blob> =>
		Blob.use((blob) => blob.delete(key));
	static readonly list = (
		options?: BlobListOptions,
	): Effect.Effect<ReadonlyArray<string>, BlobError, Blob> =>
		Blob.use((blob) => blob.list(options));

	/** The safe response for a stored object, from `Blob` or a `Bucket`: see {@link download}. */
	static readonly download = download;

	static readonly memory: Layer.Layer<Blob> = Layer.sync(Blob, memoryBlob);
}
