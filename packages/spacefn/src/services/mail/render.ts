import { Effect, Predicate, Schema } from "effect";
import type { View } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";

import { escapeHtml } from "../../html.ts";
import { type Attachment, MailError, type MailMessage, MiB } from "./message.ts";

const MailableTypeId = "~spacefn/Mailable";

type HtmlHelper = View.HelperBase<never, unknown> & Record<string, any>;

type Addresses = string | readonly string[];

export interface MailableOptions<Self, R = never> {
	/** Who gets it. Default: the Mailable's `to` field. */
	readonly to?: (mail: Self) => Addresses;
	readonly cc?: (mail: Self) => Addresses;
	/** Who gets it unseen: no header names them. */
	readonly bcc?: (mail: Self) => Addresses;
	/** Where replies go. Default: the sender. */
	readonly replyTo?: (mail: Self) => Addresses;
	/** Default: the Mail driver's `from`. */
	readonly from?: (mail: Self) => string;
	readonly subject: (mail: Self) => string;
	/** The body, as an Effect UI view: `(h, mail) => h.p("Welcome, " + mail.name)`. */
	readonly view: (h: HtmlHelper, mail: Self) => View.Child<never, never>;
	/** A plain-text body beside the HTML one. */
	readonly text?: (mail: Self) => string;
	/**
	 * Files sent with it, read when it is rendered:
	 * `(mail) => [Mail.attach({ ... }), Mail.attachFrom(Invoices, mail.key)]`.
	 */
	readonly attachments?: (
		mail: Self,
	) => ReadonlyArray<Attachment | Effect.Effect<Attachment, MailError, R>>;
}

/**
 * What a Mailable's attachments need, e.g. the Bucket they are read from:
 * a phantom on its instances, so `Mail.send` asks for it.
 */
export interface MailableNeeds<R> {
	readonly "~spacefn/mailNeeds"?: (_: never) => R;
}

/** What sending `M` needs beyond `Mail`: nothing for a plain `object`. */
export type NeedsOf<M> = M extends MailableNeeds<infer R> ? (unknown extends R ? never : R) : never;

/** What spacefn reads of a Mailable class. */
interface MailableInfo {
	readonly tag: string;
	readonly options: MailableOptions<any, any>;
}

/** A Mailable class, from `Mailable.Class`: a Schema class with a subject and a view. */
export type MailableClass<Self, S extends Schema.Top> = S & {
	readonly [MailableTypeId]: MailableInfo;
	readonly "~spacefn/self"?: Self;
};

export const isMailable = (value: unknown): boolean =>
	Predicate.isObject(value) && Predicate.hasProperty(value.constructor, MailableTypeId);

export const infoOf = (mail: object): MailableInfo =>
	(mail.constructor as unknown as { readonly [MailableTypeId]: MailableInfo })[MailableTypeId];

/** Any Mailable class, as `Mail.job` lists them. */
export type AnyMailableClass = Schema.Top & { readonly [MailableTypeId]: MailableInfo };

/** The tag of a Mailable class, or undefined for a class that isn't one. */
export const mailableTag = (value: unknown): string | undefined =>
	Predicate.hasProperty(value, MailableTypeId)
		? (value as unknown as AnyMailableClass)[MailableTypeId].tag
		: undefined;

const document = (subject: string, body: string) =>
	`<!doctype html>\n<html><head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head><body>${body}</body></html>`;

// CR, LF and the other control characters: in a header they start a new one.
// oxlint-disable-next-line no-control-regex -- control characters are what it looks for.
const CONTROL = /[\u0000-\u001f\u007f]/;
// `ada@example.com` or `Ada <ada@example.com>`.
const ADDRESS = /^(?:[^<>@]*<[^\s<>@]+@[^\s<>@]+>|[^\s<>@]+@[^\s<>@]+)$/;

const isAddress = (value: unknown): value is string =>
	typeof value === "string" && !CONTROL.test(value) && ADDRESS.test(value.trim());

const list = (value: unknown): string[] | undefined =>
	typeof value === "string" ? [value] : Array.isArray(value) ? (value as string[]) : undefined;

const size = (bytes: number) =>
	bytes >= MiB ? `${(bytes / MiB).toFixed(1)} MiB` : `${Math.ceil(bytes / 1024)} KiB`;

export interface RenderOptions {
	/** The driver's limit on one mail's attachments, in bytes. */
	readonly maxAttachmentBytes?: number;
}

/**
 * Renders a Mailable to the message a driver sends. It refuses an address
 * that isn't one and a control character (a line break) in the subject, so no
 * driver can be made to write a header of the sender's choosing.
 */
export const renderMail = <M extends object>(
	mail: M,
	render?: RenderOptions,
): Effect.Effect<MailMessage, MailError, NeedsOf<M>> =>
	Effect.gen(function* () {
		const { tag, options } = infoOf(mail);
		const recipients =
			list(options.to ? options.to(mail) : (mail as { readonly to?: unknown }).to) ?? [];
		if (recipients.length === 0 || recipients.some((r) => typeof r !== "string"))
			return yield* new MailError({
				message: `${tag} has no recipient: give it a to field or a to option`,
			});
		const addresses = (field: "cc" | "bcc" | "replyTo") => {
			const option = options[field];
			return option ? list(option(mail)) : undefined;
		};
		const cc = addresses("cc");
		const bcc = addresses("bcc");
		const replyTo = addresses("replyTo");
		const invalid = [...recipients, ...(cc ?? []), ...(bcc ?? []), ...(replyTo ?? [])].find(
			(recipient) => !isAddress(recipient),
		);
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
		const attachments: Attachment[] = [];
		let bytes = 0;
		for (const item of options.attachments ? options.attachments(mail) : []) {
			const attachment: Attachment = Effect.isEffect(item)
				? yield* item as Effect.Effect<Attachment, MailError>
				: item;
			if (attachment.filename === "" || CONTROL.test(attachment.filename))
				return yield* new MailError({
					message: `${tag}: the attachment name ${JSON.stringify(attachment.filename)} is empty or has a control character`,
				});
			if (CONTROL.test(attachment.contentType) || !attachment.contentType.includes("/"))
				return yield* new MailError({
					message: `${tag}: ${attachment.filename} has no valid content type`,
				});
			bytes += attachment.content.length;
			const limit = render?.maxAttachmentBytes;
			if (limit !== undefined && bytes > limit)
				return yield* new MailError({
					message: `${tag}: ${attachment.filename} takes the attachments to ${size(bytes)}, over the Mail driver's limit of ${size(limit)}`,
				});
			attachments.push(attachment);
		}
		return {
			to: recipients,
			...(cc?.length ? { cc } : {}),
			...(bcc?.length ? { bcc } : {}),
			...(replyTo?.length ? { replyTo } : {}),
			...(from === undefined ? {} : { from }),
			subject,
			html: document(subject, rendered.html),
			...(options.text ? { text: options.text(mail) } : {}),
			...(attachments.length > 0 ? { attachments } : {}),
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
		<const Fields extends Schema.Struct.Fields, R = never>(
			fields: Fields,
			options: MailableOptions<Schema.Struct.Type<Fields>, R>,
		) => {
			const Base = Schema.Class<Self>(tag)(fields);
			Object.defineProperty(Base, MailableTypeId, { value: { tag, options } });
			return Base as typeof Base & { readonly [MailableTypeId]: MailableInfo } & (new (
					...args: any[]
				) => MailableNeeds<R>);
		},
} as const;
