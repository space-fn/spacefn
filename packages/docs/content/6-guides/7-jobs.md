---
icon: clock-play
---

# Queues and crons

## Queues

A queue is a Resource, declared in `infra/`:

```ts [infra/queue.ts]
import { Queue } from "spacefn";

export const Emails = Queue.make("emails");
```

Code sends to it with `Emails.send(body)`. Its consumer decodes the body with a schema before your handler sees it:

```ts [modules/emails/emails.ts]
import { Schema } from "effect";

import { Emails } from "#infra/queue.ts";
import { Mailer } from "#lib/mailer.ts";

/** What the `emails` queue carries. */
export const Email = Schema.Struct({ to: Schema.String, subject: Schema.String });

/** Sends it later: puts it on the queue. */
export const later = (email: typeof Email.Type) => Emails.send(email);

/** Sends it now: the queue's consumer. */
export const send = ({ to, subject }: typeof Email.Type) => Mailer.send(to, subject);
```

```ts [app/entry.ts]
import { app, queue } from "spacefn";

import { Emails } from "#infra/queue.ts";
import * as Email from "#modules/emails/emails.ts";

export default app(manifest, {
	// ...
	queues: [queue(Emails, { body: Email.Email, handler: Email.send, retryDelay: "30 seconds" })],
});
```

The App that sends lists `Emails` in `uses`; the App that runs the consumer also lists it in `consumes`, in `infra/app.ts`. Leaving either out is a type error at `App.make`. The handler also gets the message as a second argument, `(body, message)`.

- Each message is acknowledged once its handler succeeds and retried when it fails, so one bad message doesn't redeliver the batch. A body that doesn't decode is retried too.
- After 3 retries a message is dropped, with an error in the log.
- `message.attempts` is 1 on the first delivery; `message.id` identifies it in logs.
- `concurrency` (default 1, in order) is how many messages of a batch run at once; `retryDelay` is the wait before a retry.
- Delivery is at least once, so make handlers safe to run twice.

On Cloudflare it's a Cloudflare Queue, named `<stack>-<stage>-<name>`, and the consuming Worker. On Node the queue is a table in the state database, consumed by the queue process; a message whose process died is delivered again about a minute later.

## Crons

A schedule is a Resource too, and its job is in the entry:

```ts [infra/queue.ts]
import { Cron } from "spacefn";

export const Nightly = Cron.make("nightly", "0 3 * * *");
```

```ts [app/entry.ts]
import { cron } from "spacefn";

import { Nightly } from "#infra/queue.ts";
import * as Sessions from "#modules/accounts/sessions.ts";

export default app(manifest, {
	// ...
	crons: [cron(Nightly, Sessions.deleteExpired)],
});
```

The App lists `Nightly` in `uses`. The schedule is five fields in UTC: minute, hour, day of month, month, day of week. Lists (`1,15`), ranges (`9-17`), steps (`*/5`) and names (`MON-FRI`, `JAN`) work; when both day fields are set, a day matching either runs the job, as in cron. `Cron.make` checks it when `infra/` loads.

Jobs on the same schedule run at once, and one failing doesn't stop the others; a failure is logged.

On Cloudflare these are Cron Triggers on the Worker. On Node the cron process runs them at the start of each matching minute; run only one cron process, or each job runs once per process.
