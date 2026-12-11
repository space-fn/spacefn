import { Config, Effect, Redacted, Schedule } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import type { DurationInput } from "../../duration.ts";
import { defaultSender, senderOf, settingsOf } from "./env.ts";
import { MailError, type MailShape, MiB, threadHeaders } from "./message.ts";
import { base64 } from "./mime.ts";

export interface ResendOptions<E, R> {
	/** The API key. Default: the `RESEND_KEY` variable. */
	readonly apiKey?:
		| string
		| Redacted.Redacted<string>
		| Effect.Effect<string | Redacted.Redacted<string>, E, R>;
	/**
	 * The sender when a Mailable doesn't name one: `"Shop <hello@example.com>"`.
	 * Default: the `MAIL_FROM_ADDRESS` and `MAIL_FROM_NAME` variables.
	 */
	readonly from?: string;
	/** How long a send may take, with its retries: 30 seconds by default. */
	readonly timeout?: DurationInput;
	/** How often a send is tried again after a 429, a 5xx or a network error: 2 by default. */
	readonly retries?: number;
}

/**
 * Sends through Resend's HTTP API. A send that fails for a while (a 429, a
 * 5xx, a network error) is tried again, under one `Idempotency-Key` so Resend
 * mails it once.
 */
export const resend = <E, R>(
	options: ResendOptions<E, R> = {},
): Effect.Effect<MailShape, E, R | HttpClient.HttpClient> =>
	Effect.gen(function* () {
		const key = Effect.isEffect(options.apiKey) ? yield* options.apiKey : options.apiKey;
		const settings = yield* settingsOf(
			Config.all({
				token:
					key === undefined
						? Config.map(Config.Redacted("RESEND_KEY"), Redacted.value)
						: Config.succeed(Redacted.isRedacted(key) ? Redacted.value(key) : key),
				from: defaultSender(options.from),
			}),
			"Mail.resend needs an API key: set RESEND_KEY or pass apiKey",
		);
		const client = (yield* HttpClient.HttpClient).pipe(
			HttpClient.filterStatusOk,
			HttpClient.retryTransient({
				times: options.retries ?? 2,
				schedule: Schedule.exponential("250 millis").pipe(
					Schedule.while(HttpClient.retryAfterAtMost("10 seconds")),
				),
			}),
			// After the retries, so it bounds a send with all its tries.
			HttpClient.timeout(options.timeout ?? "30 seconds"),
		);
		return {
			// Resend takes 40 MB once encoded; base64 grows a file by a third.
			maxAttachmentBytes: 28 * MiB,
			send: (message) =>
				Effect.gen(function* () {
					const { token, from: fallback } = yield* settings;
					const from = yield* senderOf(message, fallback, "Mail.resend");
					return yield* HttpClientRequest.post("https://api.resend.com/emails").pipe(
						HttpClientRequest.bearerToken(token),
						HttpClientRequest.setHeader(
							"idempotency-key",
							message.idempotencyKey ?? crypto.randomUUID(),
						),
						HttpClientRequest.bodyJsonUnsafe({
							from,
							to: message.to,
							...(message.cc ? { cc: message.cc } : {}),
							...(message.bcc ? { bcc: message.bcc } : {}),
							...(message.replyTo ? { reply_to: message.replyTo } : {}),
							...(Object.keys(threadHeaders(message)).length
								? { headers: threadHeaders(message) }
								: {}),
							subject: message.subject,
							html: message.html,
							...(message.text === undefined ? {} : { text: message.text }),
							...(message.attachments
								? {
										attachments: message.attachments.map((a) => ({
											filename: a.filename,
											content: base64(a.content),
											content_type: a.contentType,
										})),
									}
								: {}),
						}),
						client.execute,
						Effect.asVoid,
						Effect.mapError(
							(cause) => new MailError({ message: "Resend refused the mail", cause }),
						),
					);
				}),
		};
	});
