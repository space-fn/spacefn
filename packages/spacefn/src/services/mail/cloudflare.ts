import { Effect } from "effect";

import { binding, CloudflareEnv } from "../../cloudflare/bindings.ts";
import { senderOn, type MailerShape } from "./mailer.ts";
import { MailError, type MailShape, MiB } from "./message.ts";

export interface CloudflareMailOptions {
	/** The sender when a Mailable doesn't name one. Default: `no-reply@<the Mailer's domain>`. */
	readonly from?: string;
}

/** The part of a `send_email` binding the driver uses, in its builder form. */
interface SendEmail {
	send(message: {
		from: string;
		to: string[];
		cc?: string[];
		bcc?: string[];
		replyTo?: string;
		subject: string;
		html: string;
		text?: string;
		attachments?: {
			disposition: "attachment";
			filename: string;
			type: string;
			content: Uint8Array;
		}[];
	}): Promise<unknown>;
}

/**
 * Sends through Cloudflare Email Service, with the Mailer's `send_email`
 * binding. Cloudflare has no idempotency key: a send that is tried again after
 * a lost answer may mail twice.
 */
export const cloudflare = (
	mailer: MailerShape,
	options: CloudflareMailOptions = {},
): Effect.Effect<MailShape, never, CloudflareEnv> =>
	Effect.gen(function* () {
		const env = yield* CloudflareEnv;
		return {
			// Cloudflare takes 25 MiB a message; base64 grows a file by a third.
			maxAttachmentBytes: 18 * MiB,
			send: (message) =>
				Effect.gen(function* () {
					const from = yield* senderOn(mailer, message.from, options.from);
					if ((message.replyTo?.length ?? 0) > 1)
						return yield* new MailError({
							message: `${message.mailable ?? "The mail"} has more than one Reply-To address, and Cloudflare takes one`,
						});
					const email = binding<SendEmail>(env, mailer.binding, "send_email");
					yield* Effect.tryPromise({
						try: () =>
							email.send({
								from,
								to: [...message.to],
								...(message.cc ? { cc: [...message.cc] } : {}),
								...(message.bcc ? { bcc: [...message.bcc] } : {}),
								...(message.replyTo?.[0] ? { replyTo: message.replyTo[0] } : {}),
								subject: message.subject,
								html: message.html,
								...(message.text === undefined ? {} : { text: message.text }),
								...(message.attachments?.length
									? {
											attachments: message.attachments.map((file) => ({
												disposition: "attachment" as const,
												filename: file.filename,
												type: file.contentType,
												content: file.content,
											})),
										}
									: {}),
							}),
						catch: (cause) => new MailError({ message: "Cloudflare refused the mail", cause }),
					});
				}),
		};
	});
