import { type Effect, Schema } from "effect";

export class MailError extends Schema.TaggedError<MailError>()("MailError", {
	message: Schema.String,
	cause: Schema.optional(Schema.Defect()),
}) {}

/** A file sent with a mail, from `Mail.attach` or `Mail.attachFrom`. */
export interface Attachment {
	readonly filename: string;
	readonly content: Uint8Array;
	/** Default: `application/octet-stream`. */
	readonly contentType: string;
}

/** One rendered email, as a Mail driver sends it. */
export interface MailMessage {
	readonly to: readonly string[];
	readonly cc?: readonly string[];
	/** Sent to, and named in no header. */
	readonly bcc?: readonly string[];
	readonly replyTo?: readonly string[];
	/** Default: the driver's `from`. */
	readonly from?: string;
	readonly subject: string;
	readonly html: string;
	readonly text?: string;
	readonly attachments?: readonly Attachment[];
	/** The Message-ID of the mail this one answers, e.g. `<abc@example.com>`. */
	readonly inReplyTo?: string;
	/** The Message-IDs of the thread so far, oldest first. */
	readonly references?: readonly string[];
	/** The Mailable it was rendered from, e.g. `WelcomeMail`. */
	readonly mailable?: string;
	/** Names this send, so a driver that can sends it once however often it is asked. */
	readonly idempotencyKey?: string;
}

/** The threading headers of `message`, for a driver that takes them as a record. */
export const threadHeaders = (message: MailMessage): Record<string, string> => ({
	...(message.inReplyTo === undefined ? {} : { "In-Reply-To": message.inReplyTo }),
	...(message.references?.length ? { References: message.references.join(" ") } : {}),
});

export interface MailShape {
	readonly send: (message: MailMessage) => Effect.Effect<void, MailError>;
	/**
	 * The most the attachments of one mail may weigh, in bytes, before they are
	 * encoded. `Mail.send` checks it at render. Default: no limit.
	 */
	readonly maxAttachmentBytes?: number;
}

/** 1 MiB, for drivers' limits. */
export const MiB = 1024 * 1024;
