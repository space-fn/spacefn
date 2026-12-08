import { Config, Context, Effect, Layer } from "effect";
import type { HttpClient } from "effect/http";

import type { ResourceId } from "../../resource.ts";
import { attach, attachFrom } from "./attachment.ts";
import { cloudflare, type CloudflareMailOptions, type SendEmailBindings } from "./cloudflare.ts";
import { inbox, type InboxOptions, type InboxResource } from "./inbox.ts";
import { mailJob, type MailJob, type MailJobOptions } from "./job.ts";
import { type MailerResource, sender } from "./mailer.ts";
import { MailError, type MailMessage, type MailShape } from "./message.ts";
import { type AnyMailableClass, infoOf, type NeedsOf, renderMail } from "./render.ts";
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
	type NeedsOf,
} from "./render.ts";
export type { ResendOptions } from "./resend.ts";
export type { CloudflareMailOptions } from "./cloudflare.ts";
export type { SesOptions } from "./ses.ts";
export type { SmtpOptions } from "./smtp.ts";
export type { MailJob, MailJobOptions } from "./job.ts";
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
export { mailerBinding, type MailerInfo, type MailerResource, type MailerShape } from "./mailer.ts";

export interface SendOptions {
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

/** What `Mail.memory` recorded, for assertions in tests. */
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
				message: `${message.mailable ?? "Mail"} wasn't sent: the App has no Mail driver. Put one, such as Mail.resend(...), after platform(manifest) in the entry's services, or Mail.log to send nothing on purpose`,
			}),
		),
};

/**
 * The Mail Capability: renders Mailables and hands them to a driver. The
 * Platforms send nothing on their own (see `Mail.platform`); put a real driver
 * such as `Mail.resend(...)` after `platform(manifest)` in the entry's
 * `services` to send for real.
 */
export class Mail extends Context.Service<Mail, MailShape>()("spacefn/Mail") {
	/**
	 * Renders `mail` and sends it now. It fails if its attachments weigh more
	 * than the driver takes. To send it later, use `Mail.job`.
	 */
	static readonly send = <M extends object>(
		mail: M,
		options?: SendOptions,
	): Effect.Effect<void, MailError, Mail | NeedsOf<M>> =>
		Effect.gen(function* () {
			const driver = yield* Mail;
			const message = yield* renderMail(
				mail,
				driver.maxAttachmentBytes === undefined
					? undefined
					: { maxAttachmentBytes: driver.maxAttachmentBytes },
			);
			yield* driver.send({ ...message, ...options });
		}).pipe(
			Effect.withSpan(`Mail ${infoOf(mail).tag}`, {
				attributes: { "mail.mailable": infoOf(mail).tag },
			}),
		);

	/**
	 * A Job that sends Mailables later, from `queue`: list it in the `jobs` of
	 * the entry.ts of the App that runs the queue. Each send's idempotency key
	 * is the queue message's id, so a driver that takes one (Resend) doesn't
	 * mail twice when the Job is tried again.
	 *
	 * ```ts
	 * export const SendMail = Mail.job({ queue: Emails, mailables: [WelcomeMail, InvoiceMail] });
	 * yield* SendMail.send(new WelcomeMail({ to }));
	 * ```
	 */
	static readonly job = <const Name extends string, const M extends readonly AnyMailableClass[]>(
		options: MailJobOptions<Name, M>,
	): MailJob<Name, M, Mail> =>
		mailJob(options, (mail, run) => Mail.send(mail, { idempotencyKey: run.id }));

	/**
	 * An **Inbox**: receives mail at `addresses`, all on `domain`, and keeps
	 * each one's bytes in a bucket of its own. List `Support.handle(...)` in
	 * the entry's `inboxes`; `mail.reply(...)` sends through this Capability.
	 *
	 * ```ts
	 * export const Support = Mail.inbox("support", {
	 * 	domain: "in.example.com",
	 * 	addresses: ["help@in.example.com"],
	 * });
	 * ```
	 */
	static readonly inbox = <const Name extends string, const Domain extends string>(
		name: Name,
		options: InboxOptions<Domain>,
	): InboxResource<Name> => inbox(name, options, (mail, thread) => Mail.send(mail, thread));

	/** A file to send with a Mailable, from its `attachments` option. */
	static readonly attach = attach;

	/** A file read from a Bucket when the Mailable is rendered: `Mail.attachFrom(Invoices, key)`. */
	static readonly attachFrom = attachFrom;

	/** Logs each message's recipients and subject instead of sending it. */
	static readonly log: Layer.Layer<Mail> = Layer.succeed(Mail, logged({ preview: false }));

	/**
	 * What the Platforms provide until a real driver follows. In `space dev` it
	 * logs each message and keeps it for Observe's Mail previews; deployed, each
	 * send fails with a `MailError` that says the App has no driver.
	 */
	static readonly platform = (manifest: {
		readonly dev?: boolean | undefined;
	}): Layer.Layer<Mail> =>
		Layer.succeed(Mail, manifest.dev === true ? logged({ preview: true }) : missing);

	/** Records each message in {@link MailOutbox} instead of sending it. */
	static readonly memory: Layer.Layer<Mail | MailOutbox> = Layer.effectContext(
		Effect.sync(() => {
			const sent: SentMail[] = [];
			return Context.make(Mail, {
				send: (message) => Effect.sync(() => void sent.push(message)),
			}).pipe(Context.add(MailOutbox, { sent: Effect.sync(() => [...sent]) }));
		}),
	);

	/**
	 * Declares a **Mailer**, in `infra/`: sending from the App's own domain.
	 * List it in the App's `uses` and pass it to `Mail.cloudflare` or `Mail.ses`.
	 *
	 * ```ts
	 * export const Mailer = Mail.sender({ domain: "mail.example.com" });
	 * ```
	 */
	static readonly sender = sender;

	/**
	 * Sends through Cloudflare Email Service from the Mailer's domain, on
	 * Cloudflare: the Mailer's `send_email` binding. `space dev` sends to
	 * Alchemy's local stand-in.
	 */
	static readonly cloudflare = <Domain extends string>(
		mailer: MailerResource<Domain>,
		options?: CloudflareMailOptions,
	): Layer.Layer<Mail, never, ResourceId<`mailer:${Domain}`> | SendEmailBindings> =>
		Layer.effect(
			Mail,
			Effect.gen(function* () {
				return yield* cloudflare(yield* mailer, options);
			}),
		);

	/**
	 * Sends through Amazon SES from the Mailer's domain, on any Platform. On
	 * AWS the Function's role may send; elsewhere set `AWS_ACCESS_KEY_ID`,
	 * `AWS_SECRET_ACCESS_KEY` and `AWS_REGION`.
	 */
	static readonly ses = <Domain extends string>(
		mailer: MailerResource<Domain>,
		options?: SesOptions,
	): Layer.Layer<Mail, never, ResourceId<`mailer:${Domain}`> | HttpClient.HttpClient> =>
		Layer.effect(
			Mail,
			Effect.gen(function* () {
				return yield* ses(yield* mailer, options);
			}),
		);

	/**
	 * Sends through an SMTP server, on Node, AWS and in `space dev`: not on
	 * Workers, which have no node:net.
	 *
	 * ```ts
	 * Mail.smtp({ host: "smtp.example.com", auth: { user: "shop", password: Env.secret("SMTP_PASSWORD") }, from: "hello@example.com" })
	 * ```
	 */
	static readonly smtp = <E = never, R = never>(
		options: SmtpOptions<E, R>,
	): Layer.Layer<Mail, E, R> => Layer.effect(Mail, smtp(options));

	/**
	 * Sends through Resend's HTTP API. A send that fails for a while (a 429, a
	 * 5xx, a network error) is tried again, under one `Idempotency-Key` so Resend
	 * mails it once.
	 */
	static readonly resend = <E = never, R = never>(
		options: ResendOptions<E, R>,
	): Layer.Layer<Mail, E, R | HttpClient.HttpClient> => Layer.effect(Mail, resend(options));
}
