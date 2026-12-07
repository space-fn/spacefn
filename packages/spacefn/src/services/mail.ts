import {
	Config,
	Context,
	type Duration,
	Effect,
	Layer,
	Predicate,
	Redacted,
	Schedule,
	Schema,
} from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import type { View } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";

import { escapeHtml } from "../html.ts";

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

export interface SendOptions {
	/**
	 * A name for this send, the same on each try: a Job that runs again after a
	 * lost answer then doesn't mail twice. Resend remembers a key for 24 hours.
	 */
	readonly idempotencyKey?: string;
}

export interface MailShape {
	readonly send: (message: MailMessage) => Effect.Effect<void, MailError>;
}

const MailableTypeId = "~spacefn/Mailable";

type HtmlHelper = View.HelperBase<never, unknown> & Record<string, any>;

export interface MailableOptions<Self> {
	/** Who gets it. Default: the Mailable's `to` field. */
	readonly to?: (mail: Self) => string | readonly string[];
	/** Default: the Mail driver's `from`. */
	readonly from?: (mail: Self) => string;
	readonly subject: (mail: Self) => string;
	/** The body, as an Effect UI view: `(h, mail) => h.p("Welcome, " + mail.name)`. */
	readonly view: (h: HtmlHelper, mail: Self) => View.Child<never, never>;
	/** A plain-text body beside the HTML one. */
	readonly text?: (mail: Self) => string;
}

/** What spacefn reads of a Mailable class. */
interface MailableInfo {
	readonly tag: string;
	readonly options: MailableOptions<any>;
}

/** A Mailable class, from `Mailable.Class`: a Schema class with a subject and a view. */
export type MailableClass<Self, S extends Schema.Top> = S & {
	readonly [MailableTypeId]: MailableInfo;
	readonly "~spacefn/self"?: Self;
};

export const isMailable = (value: unknown): boolean =>
	Predicate.isObject(value) && Predicate.hasProperty(value.constructor, MailableTypeId);

const infoOf = (mail: object): MailableInfo =>
	(mail.constructor as unknown as { readonly [MailableTypeId]: MailableInfo })[MailableTypeId];

const document = (subject: string, body: string) =>
	`<!doctype html>\n<html><head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head><body>${body}</body></html>`;

// CR, LF and the other control characters: in a header they start a new one.
// oxlint-disable-next-line no-control-regex -- control characters are what it looks for.
const CONTROL = /[\u0000-\u001f\u007f]/;
// `ada@example.com` or `Ada <ada@example.com>`.
const ADDRESS = /^(?:[^<>@]*<[^\s<>@]+@[^\s<>@]+>|[^\s<>@]+@[^\s<>@]+)$/;

const isAddress = (value: unknown): value is string =>
	typeof value === "string" && !CONTROL.test(value) && ADDRESS.test(value.trim());

/**
 * Renders a Mailable to the message a driver sends. It refuses an address
 * that isn't one and a control character (a line break) in the subject, so no
 * driver can be made to write a header of the sender's choosing.
 */
export const renderMail = (mail: object): Effect.Effect<MailMessage, MailError> =>
	Effect.gen(function* () {
		const { tag, options } = infoOf(mail);
		const to = options.to ? options.to(mail) : (mail as { readonly to?: unknown }).to;
		const recipients = typeof to === "string" ? [to] : Array.isArray(to) ? (to as string[]) : [];
		if (recipients.length === 0 || recipients.some((r) => typeof r !== "string"))
			return yield* new MailError({
				message: `${tag} has no recipient: give it a to field or a to option`,
			});
		const invalid = recipients.find((recipient) => !isAddress(recipient));
		if (invalid !== undefined)
			return yield* new MailError({
				message: `${tag}: ${JSON.stringify(invalid)} is not an email address`,
			});
		const from = options.from ? options.from(mail) : undefined;
		if (from !== undefined && !isAddress(from))
			return yield* new MailError({
				message: `${tag}: the sender ${JSON.stringify(from)} is not an email address`,
			});
		const subject = options.subject(mail);
		if (CONTROL.test(subject))
			return yield* new MailError({
				message: `${tag}: the subject has a line break or another control character`,
			});
		const component = Html.component({
			name: tag,
			props: Schema.Struct({}),
			model: Schema.Struct({}),
			message: Schema.Never,
		}).make({
			init: () => ({}),
			update: ($: { readonly model: {} }) => $.model,
			view: (h: unknown) => options.view(h as HtmlHelper, mail),
		} as never);
		const rendered = yield* HtmlServer.renderToHtml(component as never, {} as never, {
			static: true,
		}) as Effect.Effect<HtmlServer.Rendered<unknown>>;
		if (rendered.failures.length > 0)
			return yield* new MailError({ message: `${tag}'s view failed`, cause: rendered.failures });
		return {
			to: recipients,
			...(from === undefined ? {} : { from }),
			subject,
			html: document(subject, rendered.html),
			...(options.text ? { text: options.text(mail) } : {}),
			mailable: tag,
		};
	}).pipe(
		Effect.catchDefect((cause) =>
			Effect.fail(new MailError({ message: "The mail could not be rendered", cause })),
		),
	);

/**
 * An email, as a Schema class: its fields, a subject and an Effect UI view.
 * Send it with `Mail.send`; to send it later, send it from a Job.
 *
 * ```ts
 * export class WelcomeMail extends Mailable.Class<WelcomeMail>("WelcomeMail")(
 *   { to: Schema.String, name: Schema.String },
 *   {
 *     subject: (mail) => `Welcome, ${mail.name}`,
 *     view: (h, mail) => h.div([h.h1(`Hi ${mail.name}`), h.p("Your shop is ready.")]),
 *   },
 * ) {}
 * ```
 */
export const Mailable = {
	Class:
		<Self = never>(tag: string) =>
		<const Fields extends Schema.Struct.Fields>(
			fields: Fields,
			options: MailableOptions<Schema.Struct.Type<Fields>>,
		) => {
			const Base = Schema.Class<Self>(tag)(fields);
			Object.defineProperty(Base, MailableTypeId, { value: { tag, options } });
			return Base as typeof Base & { readonly [MailableTypeId]: MailableInfo };
		},
} as const;

export interface SentMail extends MailMessage {}

export interface MailOutboxShape {
	/** Every message sent so far, oldest first. */
	readonly sent: Effect.Effect<ReadonlyArray<SentMail>>;
}

/** What `Mail.memory` recorded, for assertions in tests. */
export class MailOutbox extends Context.Service<MailOutbox, MailOutboxShape>()(
	"spacefn/MailOutbox",
) {}

export interface ResendOptions<E, R> {
	/** The API key, e.g. an `Env.secret("RESEND_API_KEY")`. */
	readonly apiKey:
		| string
		| Redacted.Redacted<string>
		| Effect.Effect<string | Redacted.Redacted<string>, E, R>;
	/** The sender when a Mailable doesn't name one: `"Shop <hello@example.com>"`. */
	readonly from: string;
	/** How long a send may take, with its retries: 30 seconds by default. */
	readonly timeout?: Duration.Input;
	/** How often a send is tried again after a 429, a 5xx or a network error: 2 by default. */
	readonly retries?: number;
}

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
								"mail.subject": message.subject,
								"mail.html": message.html,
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
	/** Renders `mail` and sends it now. To send it later, send it from a Job. */
	static readonly send = (
		mail: object,
		options?: SendOptions,
	): Effect.Effect<void, MailError, Mail> =>
		Effect.gen(function* () {
			const message = yield* renderMail(mail);
			const driver = yield* Mail;
			yield* driver.send(
				options?.idempotencyKey === undefined
					? message
					: { ...message, idempotencyKey: options.idempotencyKey },
			);
		}).pipe(
			Effect.withSpan(`Mail ${infoOf(mail).tag}`, {
				attributes: { "mail.mailable": infoOf(mail).tag },
			}),
		);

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
	 * Sends through Resend's HTTP API. A send that fails for a while (a 429, a
	 * 5xx, a network error) is tried again, under one `Idempotency-Key` so Resend
	 * mails it once.
	 */
	static readonly resend = <E = never, R = never>(
		options: ResendOptions<E, R>,
	): Layer.Layer<Mail, E, R | HttpClient.HttpClient> =>
		Layer.effect(
			Mail,
			Effect.gen(function* () {
				const key = Effect.isEffect(options.apiKey) ? yield* options.apiKey : options.apiKey;
				const token = Redacted.isRedacted(key) ? Redacted.value(key) : key;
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
					send: (message) =>
						HttpClientRequest.post("https://api.resend.com/emails").pipe(
							HttpClientRequest.bearerToken(token),
							HttpClientRequest.setHeader(
								"idempotency-key",
								message.idempotencyKey ?? crypto.randomUUID(),
							),
							HttpClientRequest.bodyJsonUnsafe({
								from: message.from ?? options.from,
								to: message.to,
								subject: message.subject,
								html: message.html,
								...(message.text === undefined ? {} : { text: message.text }),
							}),
							client.execute,
							Effect.asVoid,
							Effect.mapError(
								(cause) => new MailError({ message: "Resend refused the mail", cause }),
							),
						),
				};
			}),
		);
}
