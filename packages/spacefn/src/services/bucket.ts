import { Context, type Duration, Effect, Layer, type Option } from "effect";

import {
	INFRA,
	resourceInfo,
	type Resource,
	type ResourceId,
	type ResourceInfo,
} from "../resource.ts";
import { signedBlobUrl } from "./blob-url.ts";
import {
	memoryBlob,
	type BlobBody,
	type BlobError,
	type BlobListOptions,
	type BlobObject,
	type BlobPut,
	type BlobPutOptions,
	type BlobShape,
	type OpenedBlob,
} from "./blob.ts";

export interface BucketShape {
	/** The objects of the bucket named `name`. */
	readonly open: (name: string) => BlobShape;
}

export interface BucketInfo<Name extends string = string> extends ResourceInfo<"bucket", Name> {
	/** Its binding, e.g. `BUCKET_UPLOADS`. */
	readonly binding: string;
}

type Id<Name extends string> = ResourceId<`bucket:${Name}`>;

/**
 * A bucket, the **Resource** `Bucket.make` declares in `infra/storage.ts`:
 * `yield* Uploads.put(key, file)`. Its layer is built on the Platform's Bucket Capability.
 */
export type BucketResource<Name extends string> = Context.Service<Id<Name>, BlobShape> &
	Resource<BucketInfo<Name>> & {
		/** Bytes, text, or a stream with its `size`: a large upload streams to the store. */
		readonly put: BlobPut<Id<Name>>;
		/** The whole object in memory. */
		readonly get: (key: string) => Effect.Effect<Option.Option<BlobObject>, BlobError, Id<Name>>;
		/** The object as a stream with its size, for large ones. */
		readonly open: (key: string) => Effect.Effect<Option.Option<OpenedBlob>, BlobError, Id<Name>>;
		readonly delete: (key: string) => Effect.Effect<void, BlobError, Id<Name>>;
		readonly list: (
			options?: BlobListOptions,
		) => Effect.Effect<ReadonlyArray<string>, BlobError, Id<Name>>;
		/**
		 * A link to `key` that works without a session until `expiresIn` has
		 * passed: the App's own `/_space/blob/<bucket>/<key>?exp=…&sig=…`, signed
		 * with `APP_KEY`, relative to the App's origin. The route serves the
		 * object as {@link Blob.download} does; on AWS it redirects to S3.
		 */
		readonly signedUrl: (
			key: string,
			options: BucketSignedUrlOptions,
		) => Effect.Effect<string, never, Id<Name>>;
		readonly layer: Layer.Layer<Id<Name>, never, Bucket>;
	};

export interface BucketSignedUrlOptions {
	/** How long the link works, e.g. `"15 minutes"`. */
	readonly expiresIn: Duration.Input;
	/** Show it in the page when its type allows (`Blob.download`'s `inline`), instead of saving it. */
	readonly inline?: boolean;
}

/** `uploads` gives `BUCKET_UPLOADS`. */
export const bucketBinding = (name: string) =>
	`BUCKET_${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;

/**
 * The Bucket Capability: R2 on Cloudflare, S3 on AWS, a directory per bucket
 * on Node. Apps reach a bucket through its Resource, `Bucket.make`.
 */
export class Bucket extends Context.Service<Bucket, BucketShape>()("spacefn/Bucket") {
	/**
	 * Declares a bucket, in `infra/storage.ts`. The name is lowercase letters,
	 * digits and `-`. Only the Apps that list it in `uses` may reach it.
	 *
	 * ```ts
	 * export const Uploads = Bucket.make("uploads");
	 * yield* Uploads.put(`avatars/${user.id}`, bytes, { contentType: "image/png" });
	 * ```
	 */
	static readonly make = <const Name extends string>(name: Name): BucketResource<Name> => {
		if (!/^[a-z0-9][a-z0-9-]*$/.test(name))
			throw new Error(`Bucket name ${JSON.stringify(name)}: use lowercase letters, digits and -`);
		const service = Context.Service<Id<Name>, BlobShape>(`spacefn/bucket/${name}`);
		return Object.assign(service, {
			[INFRA]: resourceInfo("bucket", name, { binding: bucketBinding(name) }),
			put: (key: string, body: BlobBody, options?: BlobPutOptions & { readonly size?: number }) =>
				service.use((bucket) => bucket.put(key, body, options)),
			get: (key: string) => service.use((bucket) => bucket.get(key)),
			open: (key: string) => service.use((bucket) => bucket.open(key)),
			delete: (key: string) => service.use((bucket) => bucket.delete(key)),
			list: (options?: BlobListOptions) => service.use((bucket) => bucket.list(options)),
			signedUrl: (key: string, options: BucketSignedUrlOptions) =>
				service.use(() =>
					Effect.map(signedBlobUrl(name, key, options.expiresIn, { method: "GET" }), (url) =>
						options.inline ? `${url}&inline=1` : url,
					),
				),
			layer: Layer.effect(
				service,
				Effect.gen(function* () {
					return (yield* Bucket).open(name);
				}),
			),
		});
	};

	/** A Map per bucket. */
	static readonly memory: Layer.Layer<Bucket> = Layer.sync(Bucket, () => {
		const buckets = new Map<string, BlobShape>();
		return {
			open: (name) => {
				const existing = buckets.get(name);
				if (existing) return existing;
				const created = memoryBlob();
				buckets.set(name, created);
				return created;
			},
		};
	});
}
