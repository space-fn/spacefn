import type { Effect } from "effect";

import { Mail, type MailError } from "../../services/mail/index.ts";

/**
 * Sends the Mailable the `mail` Delivery formatted, keyed `<id>/mail`: a run
 * that is tried again after a lost answer mails once, where the driver can.
 *
 * Coded against ADR 0020: a Mailable instance and `Mail.send(mailable, { idempotencyKey })`.
 */
export const sendMail = (id: string, mailable: object): Effect.Effect<void, MailError, Mail> =>
	Mail.send(mailable, { idempotencyKey: `${id}/mail` });
