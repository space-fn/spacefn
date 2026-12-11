import { Effect } from "effect";
import { Job, Mail, Model } from "spacefn";

import { AdminEmail } from "#config/env.ts";
import { Emails } from "#config/queue.ts";

import { ShopOpenedMail } from "./mail.ts";
import { Shop } from "./models.ts";

/**
 * Mails the admin about a new shop. The shop is queued by its slug and read
 * again when the Job runs; if it was deleted by then, the Job is dropped.
 */
export class NotifyAdmin extends Job.Class<NotifyAdmin>("NotifyAdmin")(
	{ shop: Model.ref(Shop) },
	{ queue: Emails, tries: 5, backoff: ["10 seconds", "1 minute", "10 minutes"] },
	({ shop }) =>
		Effect.gen(function* () {
			const to = yield* AdminEmail;
			yield* Mail.send(new ShopOpenedMail({ name: shop.name, slug: shop.slug }), { to });
		}),
) {}
