import { Context, Effect, Layer } from "effect";

import type { ResourceId } from "../../resource.ts";
import { Mail } from "./index.ts";
import { make, senderOn, type MailerResource, type MailerShape } from "./mailer.ts";
import { MailError, type MailShape, MiB, threadHeaders } from "./message.ts";

export interface CloudflareMailOptions {
	/** The sender when a Mailable doesn't name one. Default: `no-reply@<the Mailer's domain>`. */
	readonly from?: string;
}

/** The part of a `send_email` binding the driver uses, in its builder form. */
export interface SendEmail {
	send(message: {
		from: string;
		to: string[];
		cc?: string[];
		bcc?: string[];
		replyTo?: string;
		headers?: Record<string, string>;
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
 * The Worker's `send_email` bindings by name, which the Cloudflare Platform's
 * `platform(manifest)` gives: `Mailer.mail` runs nowhere else.
 */
export class SendEmailBindings extends Context.Service<
	SendEmailBindings,
	(binding: string) => SendEmail
>()("spacefn/mail/SendEmailBindings") {}

/**
 * Sends through Cloudflare Email Service, with the Mailer's `send_email`
 * binding. Cloudflare has no idempotency key: a send that is tried again after
 * a lost answer may mail twice.
 */
export const cloudflare = (
	mailer: MailerShape,
	options: CloudflareMailOptions = {},
): Effect.Effect<MailShape, never, SendEmailBindings> =>
	Effect.gen(function* () {
		const bindings = yield* SendEmailBindings;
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
					const email = bindings(mailer.binding);
					yield* Effect.tryPromise({
						try: () =>
							email.send({
								from,
								to: [...message.to],
								...(message.cc ? { cc: [...message.cc] } : {}),
								...(message.bcc ? { bcc: [...message.bcc] } : {}),
								...(message.replyTo?.[0] ? { replyTo: message.replyTo[0] } : {}),
								...(Object.keys(threadHeaders(message)).length
									? { headers: threadHeaders(message) }
									: {}),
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

/** Declares a **Mailer**, the Resource Cloudflare Email Service sends from. */
export const Mailer = {
	make,

	/**
	 * The Mail driver that sends through Cloudflare Email Service from the
	 * Mailer's domain, with its `send_email` binding. Put it after
	 * `platform(manifest)` in the entry's `services`. Under `space dev` nothing
	 * is delivered: Alchemy's local email simulator keeps each message as a
	 * `.eml` file under `.alchemy/local/email`.
	 *
	 * ```ts
	 * services: [platform(manifest), Mailer.mail(Outgoing)],
	 * ```
	 */
	mail: <Name extends string>(
		mailer: MailerResource<Name>,
		options?: CloudflareMailOptions,
	): Layer.Layer<Mail, never, ResourceId<`mailer:${Name}`> | SendEmailBindings> =>
		Layer.effect(
			Mail,
			Effect.gen(function* () {
				return yield* cloudflare(yield* mailer, options);
			}),
		),
} as const;
