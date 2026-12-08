# `send` is now, `queue` is later

`Mail.send` sent at once while `Notify.send` queued, so one verb meant opposite things. Now `send` always runs during the request and `queue` always hands the work to a background Job, for Mail and Notifications alike. The queue is an option on the class (`Mailable.Class(...)(fields, { queue: Emails })`), and the framework builds the one Job per queue that `Mail.job` and `Notify.job` were. Codegen collects the classes that name each queue, so decoding and idempotency still live in one place.

This supersedes ADR 0021's "queued by default" and ADR 0020's built-in `Mail.job`, along with its rejection of Mailables that name their queue.

## Consequences

- `Mail.send`, `Mail.queue`, `Notification.send` and `Notification.queue`. `Notify.sendNow` is gone.
- `queue` accepts only classes that declare `{ queue }`. A class without one is a type error, never a silent inline send.
- `make:notification` and `make:mailable` scaffold `queue(...)` calls, so new code starts out queued and a slow webhook doesn't hold up a request.
- Recipients are an option of the send, `Mail.send(new Welcome({ name }), { to })`, not a magic `to` field of the Mailable. A Notification's `mail` Delivery gets `to` from the Recipient.
- The runtime errors "in two Notify.jobs" and "in no Notify.job" go away.

## Considered options

- Notification `send` queues and `sendNow` doesn't, as in Laravel. Rejected, because `send` would then mean two things.
