import { Effect, Predicate, Schema } from "effect";
import type { View } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";

import { escapeHtml } from "../../html.ts";
import { MailError, type MailMessage } from "./message.ts";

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

export const infoOf = (mail: object): MailableInfo =>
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
