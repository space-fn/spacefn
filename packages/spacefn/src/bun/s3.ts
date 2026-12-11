import { Config, Effect, Option, Redacted, Stream } from "effect";
import { BlobError, type Blob, type BlobShape, type OpenedBlob } from "spacefn";
import {
	blobListLimit,
	checkBlobKey,
	presignS3Put,
	sizedBlobStream,
	type S3Target,
} from "spacefn/internal/runtime";

/** Object storage from Laravel Cloud's keys, or `None` when `AWS_BUCKET` is unset. */
export const s3Config = Effect.gen(function* () {
	const bucket = yield* Config.option(Config.String("AWS_BUCKET"));
	if (Option.isNone(bucket)) return Option.none<S3Target>();
	const endpoint = yield* Config.option(Config.String("AWS_ENDPOINT_URL"));
	const region = yield* Config.String("AWS_REGION").pipe(
		Config.withDefault(Option.isSome(endpoint) ? "auto" : "us-east-1"),
	);
	return Option.some<S3Target>({
		bucket: bucket.value,
		region,
		endpoint: Option.getOrElse(endpoint, () => `https://s3.${region}.amazonaws.com`),
		accessKeyId: yield* Config.String("AWS_ACCESS_KEY_ID"),
		secretAccessKey: Redacted.value(yield* Config.Redacted("AWS_SECRET_ACCESS_KEY")),
	});
});

/** The part of Bun's `S3Client` spacefn calls itself. */
interface S3Calls {
	file(path: string): { presign(options: { method: "GET"; expiresIn: number }): string };
	write(path: string, data: Uint8Array | Response, options?: { type?: string }): Promise<number>;
	delete(path: string): Promise<void>;
	list(options: { prefix: string; maxKeys: number; continuationToken?: string }): Promise<{
		contents?: { key: string }[];
		isTruncated?: boolean;
		nextContinuationToken?: string;
	}>;
}

/**
 * Bun's `S3Client` where Bun's types are loaded, and the calls spacefn makes
 * otherwise, so a Node program that reaches this file never loads Bun's globals.
 */
export type S3Client = typeof globalThis extends {
	Bun: { S3Client: new (...args: never[]) => infer Client };
}
	? Client
	: S3Calls;

/** A Bucket's **Native client**: Bun's `S3Client`, and the prefix its objects' keys start with. */
export interface S3Native {
	readonly client: S3Client;
	readonly prefix: string;
}

/** Where an S3-backed {@link BlobShape} keeps its {@link S3Native}. */
export const S3_NATIVE: unique symbol = Symbol.for("spacefn/bun/s3-native");

/** Bun's `S3Client` for `target`. Under Node, which has none, it dies. */
export const s3Client = (target: S3Target): S3Client => {
	const Client = (globalThis as { Bun?: { S3Client: new (target: S3Target) => S3Client } }).Bun
		?.S3Client;
	if (!Client) throw new Error("AWS_BUCKET is set, but object storage needs Bun: run under bun");
	return new Client(target);
};

/** How long the URL a read fetches through works. */
const READ_SECONDS = 60;

/**
 * Objects under `prefix` in `target`'s bucket. A read is one GET of a URL
 * Bun presigns, so its bytes, type and time come from the same object.
 */
export const s3Blob = (
	client: S3Client,
	target: S3Target,
	prefix: string,
): BlobShape & { readonly [S3_NATIVE]: S3Native } => {
	const attempt = <A>(operation: BlobError["operation"], key: string, run: () => Promise<A>) =>
		Effect.tryPromise({ try: run, catch: (cause) => new BlobError({ operation, key, cause }) });
	/** The object's response, or `undefined` when there is none. */
	const fetchObject = async (key: string) => {
		const url = client.file(prefix + key).presign({ method: "GET", expiresIn: READ_SECONDS });
		const response = await fetch(url);
		if (response.status === 404) return (await response.body?.cancel(), undefined);
		if (!response.ok) throw new Error(`S3 answered ${response.status}: ${await response.text()}`);
		return response;
	};
	const about = (key: string, response: Response) => ({
		key,
		contentType: response.headers.get("content-type") ?? undefined,
		uploadedAt: new Date(response.headers.get("last-modified") ?? 0),
	});
	return {
		[S3_NATIVE]: { client, prefix },
		put: (key, body, options) =>
			Effect.gen(function* () {
				yield* checkBlobKey(key);
				const type = options?.contentType ? { type: options.contentType } : {};
				if (!Stream.isStream(body))
					return yield* attempt("put", key, () =>
						client.write(
							prefix + key,
							typeof body === "string" ? new TextEncoder().encode(body) : body,
							type,
						),
					);
				// A stream that fails, or comes up short of its size, aborts the upload: the old object stays.
				const stream = Stream.toReadableStream(sizedBlobStream(key, body, options));
				yield* attempt("put", key, () => client.write(prefix + key, new Response(stream), type));
			}).pipe(Effect.asVoid),
		open: (key) =>
			attempt("get", key, async () => {
				const response = await fetchObject(key);
				if (!response) return Option.none();
				return Option.some<OpenedBlob>({
					...about(key, response),
					size: Number(response.headers.get("content-length")),
					stream: Stream.fromReadableStream({
						evaluate: () => response.body!,
						onError: (cause) => new BlobError({ operation: "get", key, cause }),
					}),
				});
			}),
		get: (key) =>
			attempt("get", key, async () => {
				const response = await fetchObject(key);
				if (!response) return Option.none();
				const body = new Uint8Array(await response.arrayBuffer());
				return Option.some<Blob>({ ...about(key, response), body, size: body.byteLength });
			}),
		delete: (key) => attempt("delete", key, () => client.delete(prefix + key)),
		list: (options) =>
			attempt("list", options?.prefix ?? "", async () => {
				const limit = blobListLimit(options);
				const keys: string[] = [];
				let continuationToken: string | undefined;
				while (keys.length < limit) {
					const page = await client.list({
						prefix: prefix + (options?.prefix ?? ""),
						maxKeys: Math.min(1000, limit - keys.length),
						...(continuationToken ? { continuationToken } : {}),
					});
					for (const { key } of page.contents ?? []) keys.push(key.slice(prefix.length));
					if (!page.isTruncated || !page.nextContinuationToken) break;
					continuationToken = page.nextContinuationToken;
				}
				return keys.slice(0, limit);
			}),
		presignGet: (key, expiresIn) =>
			attempt("get", key, async () =>
				client.file(prefix + key).presign({ method: "GET", expiresIn }),
			),
		presignPut: (key, upload) => presignS3Put(target, prefix + key, upload),
	};
};
