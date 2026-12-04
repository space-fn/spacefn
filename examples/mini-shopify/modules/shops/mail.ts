import { Schema } from "effect";
import { Mailable } from "spacefn";

/** Tells the platform's admin that a shop opened. */
export class ShopOpenedMail extends Mailable.Class<ShopOpenedMail>("ShopOpenedMail")(
	{ to: Schema.String, name: Schema.String, slug: Schema.String },
	{
		subject: (mail) => `New shop: ${mail.name}`,
		view: (h, mail) =>
			h.div([h.h1(`${mail.name} is open`), h.p(`Its storefront is at /s/${mail.slug}.`)]),
		text: (mail) => `${mail.name} is open at /s/${mail.slug}.`,
	},
) {}
