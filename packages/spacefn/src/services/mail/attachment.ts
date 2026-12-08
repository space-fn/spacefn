import { Effect, Option } from "effect";

import type { BucketResource } from "../bucket.ts";
import { type Attachment, MailError } from "./message.ts";

const encoder = new TextEncoder();

export interface AttachOptions {
	readonly filename: string;
	/** A string is sent as UTF-8. */
	readonly content: Uint8Array | string;
	/** Default: `application/octet-stream`, or `text/plain; charset=utf-8` for a string. */
	readonly contentType?: string;
}

/** A file to send with a mail: `Mail.attach({ filename: "invoice.pdf", content, contentType })`. */
export const attach = (options: AttachOptions): Attachment =>
	typeof options.content === "string"
		? {
				filename: options.filename,
				content: encoder.encode(options.content),
				contentType: options.contentType ?? "text/plain; charset=utf-8",
			}
		: {
				filename: options.filename,
				content: options.content,
				contentType: options.contentType ?? "application/octet-stream",
			};

export interface AttachFromOptions {
	/** Default: the key's last segment. */
	readonly filename?: string;
	/** Default: the object's, else `application/octet-stream`. */
	readonly contentType?: string;
}

/**
 * A file read from a Bucket when the mail is rendered:
 * `Mail.attachFrom(Invoices, key)`. A missing object fails the send with a
 * `MailError`.
 */
export const attachFrom = <Name extends string>(
	bucket: BucketResource<Name>,
	key: string,
	options?: AttachFromOptions,
) =>
	bucket.get(key).pipe(
		Effect.mapError(
			(cause) => new MailError({ message: `The attachment ${key} could not be read`, cause }),
		),
		Effect.flatMap(
			Option.match({
				onNone: () =>
					Effect.fail(new MailError({ message: `The attachment ${key} is not in the bucket` })),
				onSome: (object) =>
					Effect.succeed<Attachment>({
						filename: options?.filename ?? key.slice(key.lastIndexOf("/") + 1),
						content: object.body,
						contentType: options?.contentType ?? object.contentType ?? "application/octet-stream",
					}),
			}),
		),
	);
