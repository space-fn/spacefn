/** R2's own upload URLs, signed with the bucket's S3 API token (Alchemy's `R2.S3Credentials`). */
import { Effect, Schema } from "effect";
import type { BlobUpload, PresignedUpload } from "spacefn";
import { presignS3Put } from "spacefn/internal/runtime";

/** What `R2.S3Credentials` gives the Worker, as JSON in its `<BINDING>_S3` binding. */
export const R2S3Credentials = Schema.Struct({
	endpoint: Schema.String,
	bucketName: Schema.String,
	accessKeyId: Schema.String,
	secretAccessKey: Schema.String,
});
export type R2S3Credentials = typeof R2S3Credentials.Type;

/**
 * A PUT of `upload` to `key`, for `expiresIn` seconds, with its
 * `content-type` and `content-length` signed in so R2 refuses any other.
 */
export const presignR2Put = (
	credentials: R2S3Credentials,
	key: string,
	upload: BlobUpload & { readonly expiresIn: number },
): Effect.Effect<PresignedUpload> =>
	presignS3Put(
		{
			endpoint: credentials.endpoint,
			bucket: credentials.bucketName,
			region: "auto",
			accessKeyId: credentials.accessKeyId,
			secretAccessKey: credentials.secretAccessKey,
		},
		key,
		upload,
	);
