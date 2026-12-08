# Mail: our own MIME and SMTP, a parser we depend on, and Inboxes that never lose a message

Mail gains attachments, SES, SMTP and Cloudflare drivers, queued sends, and receiving mail through an **Inbox**. Sending and receiving share the Resource model every other Capability uses, so infra can make the bindings, routes and IAM a driver needs.

- **We build MIME and SMTP ourselves.** One `mime.ts` builds multipart messages with base64 attachments and encoded subjects, for SMTP and SES raw sends alike. The SMTP client covers STARTTLS and AUTH PLAIN and LOGIN. Building a message is small and keeps the dependencies lean.
- **We parse received mail with `postal-mime`.** Parsing, unlike building, has to accept whatever the world sends: charsets, nested multiparts, broken encodings. Getting it wrong garbles real people's mail, so we take a small, dependency-free parser made for Workers.
- **Sending from your domain is a Resource, the Mailer.** Drivers are chosen in the entry, but bindings and IAM come from `infra/`. `Mail.sender(...)` is a sending subdomain and `send_email` binding on Cloudflare, and an SES identity with `ses:SendRawEmail` on AWS. `Mail.cloudflare(Mailer)` and `Mail.ses(Mailer)` take it. Resend and SMTP need none.
- **Queued mail is one built-in Job,** `Mail.job({ queue, mailables })`, listed in the entry's `jobs`. Its list of Mailables decodes the payload with its type, and the idempotency key defaults to the queue message's id, so a retried send mails once.
- **An Inbox lives on its own subdomain.** Email Routing takes over a zone's MX records, so an Inbox on the zone apex could cut off a company's existing mail. The build refuses the apex unless the Inbox says `apex: true`.
- **An Inbox never bounces because its handler failed.** Cloudflare can't signal a temporary failure, so the framework keeps the original bytes in the Inbox's Bucket before the handler runs, and records a failure in Observe instead of bouncing the mail.
- **Replies go through the Mailer, on every Platform.** Cloudflare's native reply fails when DMARC doesn't pass and exists only on Workers. An Inbox that replies needs a Mailer, and the types check it.
- **Received mail carries its authentication results** (`spf`, `dkim`, `dmarc`), since `From` can be forged.

## Considered options

- `nodemailer` for SMTP: rejected, since the client is small and the MIME builder is needed for SES anyway.
- A Mailable that queues itself (`WelcomeMail.queue(...)`), or no built-in queued send: rejected, since one Job with a typed list keeps decoding and idempotency in one place.
- Cloudflare's native `reply`: rejected for the reasons above.
- Receiving on Node and Bun: deferred. They would get a raw-MIME webhook Endpoint with a signing secret.
- Threads, labels and mailbox storage: left to apps and an example app, since storing mail is app-specific.
