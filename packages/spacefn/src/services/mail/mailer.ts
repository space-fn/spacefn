import { Context, Effect, Layer } from "effect";

import {
	INFRA,
	resourceInfo,
	type Resource,
	type ResourceId,
	type ResourceInfo,
} from "../../resource.ts";
import { MailError } from "./message.ts";
import { bareAddress } from "./mime.ts";

export interface MailerInfo<Name extends string = string> extends ResourceInfo<"mailer", Name> {
	/** The domain it sends from, e.g. `mail.example.com`. */
	readonly domain: string;
	/** Its binding, e.g. `MAILER_MAIL_EXAMPLE_COM`: the `send_email` binding on Cloudflare. */
	readonly binding: string;
}

/** What a Mail driver reads of a Mailer. */
export interface MailerShape {
	readonly domain: string;
	readonly binding: string;
}

type Id<Name extends string> = ResourceId<`mailer:${Name}`>;

/**
 * A **Mailer**, the Resource `Mailer.make` declares in `infra/`: sending from
 * the App's own domain. `MailDriver.cloudflare(Mailer)` and
 * `MailDriver.ses(Mailer)` send through it.
 */
export type MailerResource<Name extends string = string> = Context.Service<Id<Name>, MailerShape> &
	Resource<MailerInfo<Name>> & {
		readonly domain: string;
		readonly layer: Layer.Layer<Id<Name>>;
	};

/** The Mailer's key, `mailer:<name>`, as the Resource the drivers need. */
export type MailerId<M extends MailerResource> = M extends MailerResource<infer D> ? Id<D> : never;

/** `mail.example.com` gives `MAILER_MAIL_EXAMPLE_COM`. */
export const mailerBinding = (domain: string) =>
	`MAILER_${domain.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;

const NAME = /^[a-z][a-z0-9-]*$/;
const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/**
 * Declares a Mailer, in `infra/`. On Cloudflare it is a sending subdomain and
 * a `send_email` binding, on AWS an SES identity and `ses:SendRawEmail` on
 * the Function's role. On Cloudflare its DNS records are added to the zone the
 * domain is in; on AWS add the identity's DKIM records to the domain's DNS.
 *
 * ```ts
 * export const Outgoing = Mailer.make("outgoing", { domain: "mail.example.com" });
 * ```
 */
export const make = <const Name extends string>(
	name: Name,
	options: { readonly domain: string },
): MailerResource<Name> => {
	if (!NAME.test(name))
		throw new Error(
			`Mailer ${JSON.stringify(name)}: name it in lowercase letters, digits and dashes, such as outgoing`,
		);
	return declare(name, options.domain);
};

/** @deprecated Use `Mailer.make(name, { domain })`. This one is named after its domain. */
export const sender = <const Domain extends string>(options: {
	readonly domain: Domain;
}): MailerResource<Domain> => declare(options.domain, options.domain);

const declare = <Name extends string>(name: Name, domain: string): MailerResource<Name> => {
	if (!DOMAIN.test(domain))
		throw new Error(
			`Mailer domain ${JSON.stringify(domain)}: use a lowercase domain name, such as mail.example.com`,
		);
	const binding = mailerBinding(domain);
	const service = Context.Service<Id<Name>, MailerShape>(`spacefn/mailer/${name}`);
	return Object.assign(service, {
		[INFRA]: resourceInfo("mailer", name, { domain, binding }),
		domain,
		layer: Layer.succeed(service, { domain, binding }),
	});
};

/**
 * The sender of a message sent through a Mailer: the message's, else the
 * driver's `from`, else `no-reply@<domain>`. It fails unless the address is
 * on the Mailer's domain, which is all the Mailer may send from.
 */
export const senderOn = (
	mailer: MailerShape,
	from: string | undefined,
	fallback: string | undefined,
): Effect.Effect<string, MailError> => {
	const sender = from ?? fallback ?? `no-reply@${mailer.domain}`;
	const address = bareAddress(sender).toLowerCase();
	return address.endsWith(`@${mailer.domain}`)
		? Effect.succeed(sender)
		: Effect.fail(
				new MailError({
					message: `The sender ${address} is not on the Mailer's domain, ${mailer.domain}`,
				}),
			);
};
