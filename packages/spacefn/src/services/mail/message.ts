import { type Effect, Schema } from "effect";

export class MailError extends Schema.TaggedError<MailError>()("MailError", {
	message: Schema.String,
	cause: Schema.optional(Schema.Defect()),
}) {}

/** One rendered email, as a Mail driver sends it. */
export interface MailMessage {
	readonly to: readonly string[];
	/** Default: the driver's `from`. */
	readonly from?: string;
	readonly subject: string;
	readonly html: string;
	readonly text?: string;
	/** The Mailable it was rendered from, e.g. `WelcomeMail`. */
	readonly mailable?: string;
	/** Names this send, so a driver that can sends it once however often it is asked. */
	readonly idempotencyKey?: string;
}

export interface MailShape {
	readonly send: (message: MailMessage) => Effect.Effect<void, MailError>;
}
