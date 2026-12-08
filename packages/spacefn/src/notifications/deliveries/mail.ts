import type { Effect } from "effect";

import { Mail, type MailError } from "../../services/mail/index.ts";

/**
 * Sends the Mailable the `mail` Delivery formatted to the Recipient's `to`,
 * keyed `<id>/mail`: a run that is tried again after a lost answer mails
 * once, where the driver can.
 */
export const sendMail = (
	id: string,
	mailable: object,
	to: string,
): Effect.Effect<void, MailError, Mail> =>
	Mail.send(mailable, { to, idempotencyKey: `${id}/mail` });
