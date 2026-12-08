// Receiving mail: the Inbox Resource, its handler, and what the Platforms run
// for each mail that arrives. The Platform hands over the envelope and the
// raw bytes; the bytes are kept in the Inbox's Bucket before anything else,
// then parsed with postal-mime and given to the handler. A failing handler is
// logged on its span, for Observe, and never bounces the mail.
import { Cause, Effect, Schema } from "effect";
import PostalMime, { type Address } from "postal-mime";

import {
	INFRA,
	resourceInfo,
	type Resource,
	type ResourceId,
	type ResourceInfo,
} from "../../resource.ts";
import { Bucket, bucketBinding } from "../bucket.ts";
import type { Mail } from "./index.ts";
import type { Attachment, MailError } from "./message.ts";
import { bareAddress } from "./mime.ts";
import type { NeedsOf } from "./render.ts";

export class InboxError extends Schema.TaggedError<InboxError>()("InboxError", {
	message: Schema.String,
	cause: Schema.optional(Schema.Defect()),
}) {}

export interface InboxInfo<Name extends string = string> extends ResourceInfo<"inbox", Name> {
	/** The domain it receives on, e.g. `in.example.com`. */
	readonly domain: string;
	/** The addresses it receives, all on `domain`. */
	readonly addresses: readonly string[];
	/** It may take over the zone's own MX records: `domain` is the zone itself. */
	readonly apex: boolean;
	/** The bucket that keeps each mail's original bytes, e.g. `inbox-support`. */
	readonly bucket: string;
	/** That bucket's binding, e.g. `BUCKET_INBOX_SUPPORT`. */
	readonly bucketBinding: string;
}

export interface InboxOptions<Domain extends string> {
	/** A subdomain of its own, such as `in.example.com`: its MX records are the Inbox's. */
	readonly domain: Domain;
	readonly addresses: readonly `${string}@${Domain}`[];
	/**
	 * Receive on the zone itself (`example.com`). Its MX records then send
	 * every mail of the domain to the Inbox, so mail to the people there stops
	 * reaching them.
	 */
	readonly apex?: boolean;
}

/** An `Authentication-Results` verdict; `none` when the header doesn't say. */
export type AuthResult =
	| "pass"
	| "fail"
	| "softfail"
	| "neutral"
	| "none"
	| "temperror"
	| "permerror";

/** One header of a received mail, as it was sent: names keep their case. */
export interface ReceivedHeader {
	readonly name: string;
	readonly value: string;
}

/** A mail that arrived at an Inbox, for its handler. */
export interface ReceivedMail {
	/** The sender's address from `From`, e.g. `ada@example.com`; else the envelope's. */
	readonly from: string;
	/** The addresses in `To`. */
	readonly to: readonly string[];
	/** The Inbox address it was delivered to. */
	readonly recipient: string;
	readonly subject: string;
	readonly text: string | undefined;
	readonly html: string | undefined;
	readonly attachments: readonly Attachment[];
	readonly messageId: string | undefined;
	readonly inReplyTo: string | undefined;
	/** The Message-IDs of the thread before it, oldest first. */
	readonly references: readonly string[];
	readonly headers: readonly ReceivedHeader[];
	/** From `Authentication-Results`: `From` alone can be forged. */
	readonly auth: {
		readonly spf: AuthResult;
		readonly dkim: AuthResult;
		readonly dmarc: AuthResult;
	};
	/** Where its original bytes are kept in the Inbox's bucket. */
	readonly key: string;
	/** Its original bytes. */
	readonly raw: Effect.Effect<Uint8Array>;
	/**
	 * Sends `mail` as a reply, through the App's Mail driver: it carries
	 * `In-Reply-To` and `References`, so it joins the thread, and goes to
	 * `mail.from`.
	 */
	readonly reply: <M extends object>(mail: M) => Effect.Effect<void, MailError, Mail | NeedsOf<M>>;
	/** Sends the mail on, as it is, to `address`. On Cloudflare the address must be verified. */
	readonly forward: (address: string) => Effect.Effect<void, InboxError>;
	/** Refuses the mail: the sender gets a bounce with `reason`. */
	readonly reject: (reason: string) => Effect.Effect<void>;
}

/** Sends a rendered Mailable with threading headers: `Inbox.make` passes it in. */
export type SendReply = <M extends object>(
	mail: M,
	reply: {
		readonly to: string;
		readonly inReplyTo?: string;
		readonly references: readonly string[];
	},
) => Effect.Effect<void, MailError, any>;

type Id<Name extends string> = ResourceId<`inbox:${Name}`>;

/** A handler of an Inbox, for the entry's `inboxes`. */
export interface InboxHandler<R = any> {
	readonly inbox: InboxInfo;
	readonly run: (mail: ReceivedMail) => Effect.Effect<void, unknown, R>;
	/** @internal */
	readonly sendReply: SendReply;
}

/** What the handlers in `inboxes` need, for the check in `App.make`. */
export type InboxRequirements<I> = I extends InboxHandler<infer R> ? R : never;

/** An **Inbox**, the Resource `Inbox.make` declares in `infra/`. */
export type InboxResource<Name extends string = string> = Resource<InboxInfo<Name>> & {
	readonly name: Name;
	/**
	 * Its handler, for the entry's `inboxes`: runs once for each mail that
	 * arrives. Heavy work goes to a Job.
	 */
	readonly handle: <E, R>(
		run: (mail: ReceivedMail) => Effect.Effect<void, E, R>,
	) => InboxHandler<R | Id<Name>>;
};

const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const NAME = /^[a-z][a-z0-9-]*$/;

export const inbox = <const Name extends string, const Domain extends string>(
	name: Name,
	options: InboxOptions<Domain>,
	sendReply: SendReply,
): InboxResource<Name> => {
	const where = `Inbox ${JSON.stringify(name)}`;
	if (!NAME.test(name))
		throw new Error(`${where}: name it in lowercase letters, digits and dashes, such as support`);
	if (!DOMAIN.test(options.domain))
		throw new Error(`${where}: use a lowercase domain name, such as in.example.com`);
	if (options.addresses.length === 0) throw new Error(`${where}: give it at least one address`);
	for (const address of options.addresses)
		if (address !== address.toLowerCase() || !address.endsWith(`@${options.domain}`))
			throw new Error(`${where}: ${address} is not a lowercase address on ${options.domain}`);
	const bucket = `inbox-${name}`;
	const info: InboxInfo<Name> = resourceInfo("inbox", name, {
		domain: options.domain,
		addresses: [...options.addresses],
		apex: options.apex === true,
		bucket,
		bucketBinding: bucketBinding(bucket),
	});
	return {
		[INFRA]: info,
		name,
		handle: (run) => ({ inbox: info, run, sendReply }) as InboxHandler<any>,
	};
};

/** What a Platform hands over for each mail that arrives. */
export interface Envelope {
	/** The envelope's sender (`MAIL FROM`). */
	readonly from: string;
	/** The envelope's recipient: one Inbox address. */
	readonly to: string;
	readonly raw: Uint8Array;
	readonly forward: (address: string) => Effect.Effect<void, unknown>;
	readonly reject: (reason: string) => Effect.Effect<void>;
}

/** `user+tag@in.example.com` is delivered as `user@in.example.com`. */
const withoutTag = (address: string) => address.toLowerCase().replace(/\+[^@]*@/, "@");

/** The handler whose Inbox has `address`. */
export const handlerFor = (handlers: readonly InboxHandler[], address: string) =>
	handlers.find((handler) => handler.inbox.addresses.includes(withoutTag(address)));

const RESULTS: readonly AuthResult[] = [
	"pass",
	"fail",
	"softfail",
	"neutral",
	"none",
	"temperror",
	"permerror",
];

/** The verdicts of the first `Authentication-Results` header, the receiving server's own. */
export const authResults = (headers: readonly ReceivedHeader[]): ReceivedMail["auth"] => {
	const header = headers.find((h) => h.name.toLowerCase() === "authentication-results")?.value;
	const verdict = (method: string): AuthResult => {
		const found = header && new RegExp(`\\b${method}=([a-z]+)`, "i").exec(header)?.[1];
		const result = found?.toLowerCase() as AuthResult | undefined;
		return result && RESULTS.includes(result) ? result : "none";
	};
	return { spf: verdict("spf"), dkim: verdict("dkim"), dmarc: verdict("dmarc") };
};

const addressesOf = (list: readonly Address[] | undefined): string[] =>
	(list ?? []).flatMap((address) =>
		address.group ? address.group.map((box) => box.address) : [address.address],
	);

const bytesOf = (content: ArrayBuffer | Uint8Array | string) =>
	typeof content === "string"
		? new TextEncoder().encode(content)
		: content instanceof Uint8Array
			? content
			: new Uint8Array(content);

/** The parts of `raw` a handler reads: everything but the actions. */
export const parseMail = (
	envelope: Pick<Envelope, "from" | "to" | "raw">,
): Effect.Effect<Omit<ReceivedMail, "key" | "raw" | "reply" | "forward" | "reject">, InboxError> =>
	Effect.tryPromise({
		try: () => PostalMime.parse(envelope.raw, { attachmentEncoding: "arraybuffer" }),
		catch: (cause) => new InboxError({ message: "The mail couldn't be parsed", cause }),
	}).pipe(
		Effect.map((email) => {
			const headers = email.headers.map((h) => ({ name: h.originalKey, value: h.value }));
			const from = email.from && !email.from.group ? email.from.address : undefined;
			return {
				from: (from || bareAddress(envelope.from)).toLowerCase(),
				to: addressesOf(email.to),
				recipient: envelope.to.toLowerCase(),
				subject: email.subject ?? "",
				text: email.text,
				html: email.html,
				attachments: email.attachments.map((file) => ({
					filename: file.filename ?? "attachment",
					contentType: file.mimeType,
					content: bytesOf(file.content),
				})),
				messageId: email.messageId,
				inReplyTo: email.inReplyTo,
				references: email.references?.match(/<[^<>]+>/g) ?? [],
				headers,
				auth: authResults(headers),
			};
		}),
	);

/** Where a mail's bytes go in the Inbox's bucket: by day, then a random id. */
const keyFor = (now: Date) => `${now.toISOString().slice(0, 10)}/${crypto.randomUUID()}.eml`;

/**
 * Takes one mail for the Inbox at `envelope.to`: keeps its bytes, parses it
 * and runs the handler. It never fails: a mail to an address no handler has
 * is rejected, and anything else that goes wrong is logged on the span.
 */
export const receiveMail = (
	handlers: readonly InboxHandler[],
	envelope: Envelope,
): Effect.Effect<void, never, Bucket> => {
	const handler = handlerFor(handlers, envelope.to);
	if (!handler)
		return Effect.logWarning(`No Inbox handler for ${envelope.to}`).pipe(
			Effect.andThen(envelope.reject("No such address")),
		);
	const { inbox } = handler;
	return Effect.gen(function* () {
		const key = keyFor(new Date());
		yield* Effect.annotateCurrentSpan({ "inbox.key": key, "inbox.size": envelope.raw.length });
		// The bytes are kept first, so a mail the handler fails on can be read again.
		const bucket = (yield* Bucket).open(inbox.bucket);
		yield* bucket.put(key, envelope.raw, { contentType: "message/rfc822" });
		const parsed = yield* parseMail(envelope);
		yield* Effect.annotateCurrentSpan({
			"inbox.subject": parsed.subject,
			"inbox.dmarc": parsed.auth.dmarc,
		});
		const thread = {
			...(parsed.messageId === undefined ? {} : { inReplyTo: parsed.messageId }),
			references: parsed.messageId ? [...parsed.references, parsed.messageId] : parsed.references,
		};
		const mail: ReceivedMail = {
			...parsed,
			key,
			raw: Effect.succeed(envelope.raw),
			reply: (reply) => handler.sendReply(reply, { to: parsed.from, ...thread }),
			forward: (address) =>
				envelope
					.forward(address)
					.pipe(
						Effect.mapError(
							(cause) =>
								new InboxError({ message: `The mail wasn't forwarded to ${address}`, cause }),
						),
					),
			reject: envelope.reject,
		};
		yield* handler.run(mail);
	}).pipe(
		Effect.withSpan(`Inbox ${inbox.name}`, { attributes: { "inbox.name": inbox.name } }),
		// Never a bounce: the bytes are in the bucket, and the failure on the span.
		Effect.catchCause((cause) =>
			Effect.logError(`Inbox ${inbox.name}: the mail wasn't handled`, Cause.pretty(cause)),
		),
	);
};
