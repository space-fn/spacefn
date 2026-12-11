import { Config, Context, Effect, Layer } from "effect";
import type { HttpClient } from "effect/http";

import type { DispatchOptions } from "../../jobs/job.ts";
import type { ResourceId } from "../../resource.ts";
import type { QueueError } from "../queue.ts";
import { attach, attachFrom } from "./attachment.ts";
import { inbox, type InboxOptions, type InboxResource } from "./inbox.ts";
import { mailJobs, queueMail } from "./job.ts";
import { MailError, type MailMessage, type MailShape } from "./message.ts";
import { infoOf, type MailableQueue, type NeedsOf, type Recipients, renderMail } from "./render.ts";
import { resend, type ResendOptions } from "./resend.ts";
import { ses, type SesOptions } from "./ses.ts";
import { smtp, type SmtpOptions } from "./smtp.ts";

export type { AttachFromOptions, AttachOptions } from "./attachment.ts";
export { type Attachment, MailError, type MailMessage, type MailShape } from "./message.ts";
export { buildMime, type MimeOptions } from "./mime.ts";
export {
	isMailable,
	Mailable,
	renderMail,
	type MailableClass,
	type MailableNeeds,
	type MailableOptions,
	type MailableQueue,
	type NeedsOf,
	type Recipients,
} from "./render.ts";
export type { ResendOptions } from "./resend.ts";
export type { SesOptions } from "./ses.ts";
export type { SmtpOptions } from "./smtp.ts";
export {
	InboxError,
	type AuthResult,
	type InboxHandler,
	type InboxInfo,
	type InboxOptions,
	type InboxResource,
	type ReceivedHeader,
	type ReceivedMail,
} from "./inbox.ts";

export interface SendOptions extends Recipients {
	/**
	 * A name for this send, the same on each try: a Job that runs again after a
	 * lost answer then doesn't mail twice. Resend remembers a key for 24 hours.
	 */
	readonly idempotencyKey?: string;
	/** The Message-ID this mail answers: `In-Reply-To`. */
	readonly inReplyTo?: string;
	/** The Message-IDs of the thread so far, oldest first: `References`. */
	readonly references?: readonly string[];
}

export interface SentMail extends MailMessage {}

export interface MailOutboxShape {
	/** Every message sent so far, oldest first. */
	readonly sent: Effect.Effect<ReadonlyArray<SentMail>>;
}

/** @internal What `Mail.memory` recorded: tests read it as `app.mail.sent`. */
export class MailOutbox extends Context.Service<MailOutbox, MailOutboxShape>()(
	"spacefn/MailOutbox",
) {}

/**
 * A driver that logs each message instead of sending it. `preview` also keeps
 * the message on the `Mail` span for Observe's previews: it holds addresses
 * and reset and verify links, so only in `space dev`. Without it the span
 * says how many recipients there were, and no more. The log line then says
 * where Observe shows it, so a reset or invite link is a click away.
 */
const logged = (options: { readonly preview: boolean }): MailShape => ({
	send: (message) =>
		Effect.gen(function* () {
			const line = `Mail to ${message.to.join(", ")}: ${message.subject}`;
			const observe = options.preview ? yield* observeUrl : undefined;
			yield* Effect.logInfo(observe ? `${line} (preview at ${observe}/mail)` : line);
		}).pipe(
			Effect.annotateLogs({ mailable: message.mailable ?? "" }),
			Effect.tap(() =>
				Effect.annotateCurrentSpan(
					options.preview
						? {
								"mail.to": message.to.join(", "),
								"mail.cc": (message.cc ?? []).join(", "),
								"mail.subject": message.subject,
								"mail.html": message.html,
								"mail.attachments": JSON.stringify(
									(message.attachments ?? []).map((a) => ({
										filename: a.filename,
										contentType: a.contentType,
										size: a.content.length,
									})),
								),
							}
						: { "mail.recipients": message.to.length },
				),
			),
		),
});

/** Observe's address in `space dev`, set by the Platform. */
const observeUrl = Effect.orElseSucceed(
	Effect.map(Config.String("SPACE_OBSERVE_URL").pipe(Config.option), (url) =>
		url._tag === "Some" ? url.value.replace(/\/+$/, "") : undefined,
	),
	() => undefined,
);

/**
 * What a deployed App has until it names a driver: each send fails, so a
 * password reset can't answer as if its mail had left. The error names no
 * address.
 */
const missing: MailShape = {
	send: (message) =>
		Effect.fail(
			new MailError({
				message: `${message.mailable ?? "Mail"} wasn't sent: the App has no Mail driver. Put one, such as Mail.resend(), after platform(manifest) in the entry's services, or Mail.log to send nothing on purpose`,
			}),
		),
};

/**
 * The Mail Capability: renders Mailables and hands them to a driver. The
 * Platforms send nothing on their own: in `space dev` they log each message,
 * deployed each send fails. Put a driver such as `Mail.resend()` after
 * `platform(manifest)` in the entry's `services` to send for real.
 */
export class Mail extends Context.Service<Mail, MailShape>()("spacefn/Mail") {
	/**
	 * Renders `mail` and sends it now, to `to`. It fails if its attachments
	 * weigh more than the driver takes. To send it later, use `Mail.queue`.
	 *
	 * ```ts
	 * yield* Mail.send(new WelcomeMail({ name }), { to: user.email });
	 * ```
	 */
	static readonly send = <M extends object>(
		mail: M,
		options: SendOptions,
	): Effect.Effect<void, MailError, Mail | NeedsOf<M>> =>
		Effect.gen(function* () {
			const driver = yield* Mail;
			const message = yield* renderMail(
				mail,
				options,
				driver.maxAttachmentBytes === undefined
					? undefined
					: { maxAttachmentBytes: driver.maxAttachmentBytes },
			);
			const { to: _to, cc: _cc, bcc: _bcc, ...headers } = options;
			yield* driver.send({ ...message, ...headers });
		}).pipe(
			Effect.withSpan(`Mail ${infoOf(mail).tag}`, {
				attributes: { "mail.mailable": infoOf(mail).tag },
			}),
		);

	/**
	 * Queues `mail` to `to`, sent later by the Job the framework builds for
	 * its class's `queue`. Each send's idempotency key is the queue message's
	 * id, so a driver that takes one (Resend) doesn't mail twice when the Job
	 * is tried again. A class without `{ queue }` is a type error.
	 *
	 * ```ts
	 * yield* Mail.queue(new WelcomeMail({ name }), { to: user.email });
	 * ```
	 */
	static readonly queue = <M extends MailableQueue<string>>(
		mail: M,
		options: Recipients & DispatchOptions,
	): Effect.Effect<void, MailError | QueueError, ResourceId<`queue:${M["~spacefn/mailQueue"]}`>> =>
		queueMail(mail, options, sendQueued);

	/** A file to send with a Mailable, from its `attachments` option. */
	static readonly attach = attach;

	/** A file read from a Bucket when the Mailable is rendered: `Mail.attachFrom(Invoices, key)`. */
	static readonly attachFrom = attachFrom;

	/** A driver that logs each message's recipients and subject instead of sending it. */
	static readonly log: Layer.Layer<Mail> = Layer.succeed(Mail, logged({ preview: false }));

	/** A driver that keeps each message, for tests: `app.mail.sent` reads them. */
	static readonly memory: Layer.Layer<Mail | MailOutbox> = Layer.effectContext(
		Effect.sync(() => {
			const sent: SentMail[] = [];
			return Context.make(Mail, {
				send: (message) => Effect.sync(() => void sent.push(message)),
			}).pipe(Context.add(MailOutbox, { sent: Effect.sync(() => [...sent]) }));
		}),
	);

	/**
	 * A driver that sends through an SMTP server, on Bun and in `space dev`:
	 * not on Workers, which have no node:net. With no options it reads
	 * `MAIL_HOST`, `MAIL_PORT`, `MAIL_USERNAME`, `MAIL_PASSWORD`,
	 * `MAIL_FROM_ADDRESS` and `MAIL_FROM_NAME` when it sends.
	 *
	 * ```ts
	 * Mail.smtp({ host: "localhost", port: 1025, tls: "none" }) // Mailpit
	 * ```
	 */
	static readonly smtp = <E = never, R = never>(
		options?: SmtpOptions<E, R>,
	): Layer.Layer<Mail, E, R> => Layer.effect(Mail, smtp(options));

	/**
	 * A driver that sends through Resend's HTTP API. With no options it reads
	 * `RESEND_KEY`, `MAIL_FROM_ADDRESS` and `MAIL_FROM_NAME` when it sends. A
	 * send that fails for a while (a 429, a 5xx, a network error) is tried
	 * again, under one `Idempotency-Key` so Resend mails it once.
	 */
	static readonly resend = <E = never, R = never>(
		options?: ResendOptions<E, R>,
	): Layer.Layer<Mail, E, R | HttpClient.HttpClient> => Layer.effect(Mail, resend(options));

	/**
	 * A driver that sends through Amazon SES, on any Platform. With no options
	 * it reads `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`,
	 * `MAIL_FROM_ADDRESS` and `MAIL_FROM_NAME` when it sends.
	 */
	static readonly ses = (options?: SesOptions): Layer.Layer<Mail, never, HttpClient.HttpClient> =>
		Layer.effect(Mail, ses(options));
}

/**
 * @internal What the Platforms provide until a real driver follows. In `space
 * dev` it logs each message and keeps it for Observe's Mail previews;
 * deployed, each send fails with a `MailError` that says the App has no driver.
 */
export const platformMail = (manifest: { readonly dev?: boolean | undefined }): Layer.Layer<Mail> =>
	Layer.succeed(Mail, manifest.dev === true ? logged({ preview: true }) : missing);

/** Declares an **Inbox**, the Resource that receives mail. */
export const Inbox = {
	/**
	 * An Inbox: receives mail at `addresses`, all on `domain`, and keeps
	 * each one's bytes in a bucket of its own. List `Support.handle(...)` in
	 * the entry's `inboxes`; `mail.reply(...)` sends through the Mail Capability.
	 *
	 * ```ts
	 * export const Support = Inbox.make("support", {
	 * 	domain: "in.example.com",
	 * 	addresses: ["help@in.example.com"],
	 * });
	 * ```
	 */
	make: <const Name extends string, const Domain extends string>(
		name: Name,
		options: InboxOptions<Domain>,
	): InboxResource<Name> => inbox(name, options, (mail, reply) => Mail.send(mail, reply)),
} as const;

/** Sends a queued Mailable from its Job, keyed by the run. */
const sendQueued = (mail: object, recipients: Recipients, run: { readonly id: string }) =>
	Mail.send(mail, { ...recipients, idempotencyKey: run.id });

/** @internal The Job of each queue a loaded Mailable names. */
export const queuedMailJobs = () => mailJobs(sendQueued);
