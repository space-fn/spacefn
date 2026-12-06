---
icon: clock-play
---

# Jobs, Events and the schedule

Work that shouldn't hold up a request runs in the background: a **Job** runs later on a queue, an **Event** tells listeners something happened, the **schedule** runs tasks at set times, and **Mail** sends email, now or from a Job.

## Jobs

A Job runs on a queue, a Resource declared in `infra/`:

```ts [infra/queue.ts]
import { Queue } from "spacefn";

export const Emails = Queue.make("emails");
```

The Job is a class with a typed payload, the queue it runs on, and what it does:

```ts [modules/accounts/jobs.ts]
import { Job, Mail, Model } from "spacefn";

import { Emails } from "#infra/queue.ts";

import { WelcomeMail } from "./mail.ts";
import { User } from "./models.ts";

export class SendWelcome extends Job.Class<SendWelcome>("SendWelcome")(
	{ user: Model.ref(User) },
	{ queue: Emails, tries: 5, backoff: ["10 seconds", "1 minute", "10 minutes"] },
	({ user }) => Mail.send(new WelcomeMail({ to: user.email, name: user.name })),
) {}
```

Code queues it with `dispatch`:

```ts
yield* SendWelcome.dispatch({ user });
yield* SendWelcome.dispatch({ user }, { delay: "10 minutes", tries: 1 });
```

The entry of the App that runs it lists it in `jobs`:

```ts [app/entry.ts]
import { SendWelcome } from "#modules/accounts/jobs.ts";

export default app(manifest, {
	// ...
	jobs: [SendWelcome],
});
```

The payload's fields are Schemas, and `Model.ref(User)` for a row: the row is queued by its key and read again when the Job runs, so the Job sees it as it is then. If it was deleted in between, the Job is dropped, with a line in the log. The payload is encoded when it is dispatched, so a bad one fails there and not later.

- The App that dispatches lists the queue in `uses`, in `infra/app.ts`. Dispatching to a queue it doesn't use, or listing a Job whose queue it doesn't use, is a type error at `App.make`.
- A failing Job is retried until it has run `tries` times (default 3), then given up: moved to the queue's failed queue and logged. A run that never finished, because its process died, counts as a try too. A payload that doesn't fit the Job's fields (one queued before a deploy changed them) fails the same way every time, so it is moved to the failed queue on its first run. `backoff` is the wait before each retry: one duration, or one per retry with the last repeated. `dispatch` can override both, and `delay` holds the first run back.
- A run longer than the Job's `timeout` (default 1 minute) is interrupted and counts as failed, so one stuck Job doesn't hold up its queue. On AWS a run also ends with the Function's own timeout of 30 seconds.
- Dispatched inside `Db.transaction`, a Job is sent once the transaction commits, so its worker finds the rows, and not at all when it rolls back. This goes for Jobs that listen to an Event too. If the send fails after the commit, the request fails while the rows stay.
- The handler gets the run as a second argument: `run.attempts` is 1 on the first, `run.id` identifies the message in logs.
- Several Jobs can share a queue. Delivery is at least once on every Platform, so a Job may run twice: make its handler safe for that. There are no unique Jobs either: the same Job dispatched twice is queued twice. Where a second run would do harm (a charge, an email), have the handler check first, with a row or a `Kv` key it writes when done.

On Cloudflare the queue is a Cloudflare Queue, named `<stack>-<stage>-<name>`, consumed by the Worker of the App whose entry lists its Jobs. On Node it is a table in the state database, and the jobs process runs it, one Job of a queue at a time: a slow Job holds back the ones behind it on its queue, and another jobs process on the same state database adds a second at a time. A message whose process died is delivered again about a minute later.

### Failed Jobs

A Job that is given up is kept on a queue of its own, which nothing consumes: `emails-failed` for the queue `emails`. Its message is the Job as it was queued, plus `failed`: when, after how many tries, and the error. So `Queue.make` refuses a name ending in `-failed`.

Where they are read and retried depends on the Platform:

- **Node**, and `space dev`: `space jobs:failed` lists them, with each one's id, queue, Job and error. `space jobs:retry --id <id>` sends one back to its queue to run from its first try; `--queue emails` sends back all of one queue, `--all` every one. Both read the state database that `space` finds from where it runs, so on a server run them there, with the App's `.env`.
- **Cloudflare**: the queue `<stack>-<stage>-emails-failed` in the dashboard, where its messages can be read. It is also the dead letter queue of `emails`.
- **AWS**: the SQS queue of the same name, kept for 14 days. A redrive in the SQS console sends its messages back to `emails`.

## Events

An Event is something that happened. It has fields as a Job does, but no handler: the App decides what listens.

```ts [modules/shops/events.ts]
import { Event, Model } from "spacefn";

import { Shop } from "./models.ts";

export class ShopCreated extends Event.Class<ShopCreated>("ShopCreated")({
	shop: Model.ref(Shop),
}) {}
```

```ts
yield* ShopCreated.dispatch({ shop });
```

Its listeners are in the entry's `listen`:

```ts [app/entry.ts]
import { Effect } from "effect";
import { Listen } from "spacefn";

export default app(manifest, {
	// ...
	jobs: [NotifyAdmin],
	listen: [
		Listen.to(ShopCreated, [NotifyAdmin, ({ shop }) => Effect.log(`Shop ${shop.slug} opened`)]),
	],
});
```

A Job listener is queued with the Event's payload, so it must take the same fields. Any other listener, an Effect or a function of the Event, runs inline in the code that dispatched it. Every listener runs even when one fails; then `dispatch` fails with a `ListenerError` that holds each failure. The payload is checked against the Event's fields first: one that doesn't fit is a defect, and no listener runs.

## The schedule

The entry's `schedule` lists what runs when:

```ts [app/entry.ts]
import { Schedule } from "spacefn";

export default app(manifest, {
	// ...
	schedule: [
		Schedule.dailyAt("03:00").timezone("Asia/Yangon").run(Sessions.deleteExpired),
		Schedule.everyFiveMinutes().dispatch(CheckMonitors),
	],
});
```

- `run(effect)` runs an Effect at that time; `dispatch(Job, payload)` queues a Job, which then needs its queue in `uses` as any dispatch does.
- `Schedule.cron("0 3 * * MON-FRI")` takes five fields: minute, hour, day of month, month, day of week. Lists (`1,15`), ranges (`9-17`), steps (`*/5`) and names (`MON-FRI`, `JAN`) work; set the day of the month or the day of the week, not both: crons disagree on what the two together mean, so `Schedule.cron` refuses them. For either day use two schedules. The helpers are `everyMinute`, `everyFiveMinutes`, `everyTenMinutes`, `everyFifteenMinutes`, `everyThirtyMinutes`, `hourly`, `hourlyAt(minute)`, `daily`, `dailyAt("HH:MM")`, `weeklyOn("monday", "HH:MM")` and `monthlyOn(day, "HH:MM")`.
- Times are UTC unless given `.timezone(...)`. A task with a timezone keeps its local time through daylight saving changes: the Platforms trigger in UTC, so it gets a trigger for each offset its timezone has in a year, and runs on the one that is right that day. On the day of a change, a task set inside the hour that is skipped or repeated may miss that run or run twice.
- In a cron expression the days of the week count from 0 for Sunday (7 is Sunday too), on every Platform. Cloudflare counts from 1, so the deploy writes the days as names.
- Tasks at the same time run at once, and one failing doesn't stop the others; a failure is logged.

On Cloudflare these are Cron Triggers on the Worker, and on AWS EventBridge rules that invoke the Function. On Node the schedule process runs them at the start of each matching minute; a minute it was down for is skipped, not caught up.

What keeps a task from running twice differs by Platform:

- **Node** claims each minute in the state database, so processes that share it run a task once between them, and a task still running when it is due again skips that run, with a warning.
- **Cloudflare** runs a trigger that is delivered twice once: the first delivery claims it in the RateLimiter. A task slower than its interval does run beside itself.
- **AWS** has neither: EventBridge delivers a trigger at least once, and a slow task overlaps its next run.

So keep a task shorter than its interval and safe to run twice, or have it only dispatch a Job.

## Mail

Mail is a Capability. A **Mailable** is a Schema class with a subject and a view, written with Effect UI:

```ts [modules/accounts/mail.ts]
import { Schema } from "effect";
import { Mailable } from "spacefn";

export class WelcomeMail extends Mailable.Class<WelcomeMail>("WelcomeMail")(
	{ to: Schema.String, name: Schema.String },
	{
		subject: (mail) => `Welcome, ${mail.name}`,
		view: (h, mail) => h.div([h.h1(`Hi ${mail.name}`), h.p("Your account is ready.")]),
		text: (mail) => `Hi ${mail.name}`,
	},
) {}
```

`Mail.send(new WelcomeMail({ ... }))` renders it and sends it now. The recipients are its `to` field unless the options give `to`; the sender is the driver's `from` unless they give `from`. To send it later, send it from a Job, as `SendWelcome` above does.

An address is `ada@example.com` or `Ada <ada@example.com>`. A recipient or sender that is anything else, and a subject with a line break in it, fail the send with a `MailError` before a driver sees them, so text a user typed can't add a header or a recipient.

Until you add a driver, the Platforms send nothing: in `space dev` each message is logged and shown on Observe's Mail screen, and in a deployed App each send fails with a `MailError`, so a mail that went nowhere is never taken for one that left. Add a driver after `platform(manifest)` in the entry's `services` to send for real:

```ts [app/entry.ts]
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Mail } from "spacefn";

import { ResendKey } from "#infra/env.ts";

export default app(manifest, {
	services: [
		platform(manifest),
		resources(manifest),
		Mail.resend({ apiKey: ResendKey, from: "Shop <hello@example.com>" }).pipe(
			Layer.provide(FetchHttpClient.layer),
		),
	],
});
```

| Driver               | Sends                                                    |
| -------------------- | -------------------------------------------------------- |
| `Mail.log`           | nothing: logs the recipients and subject                 |
| none, in `space dev` | nothing: logs it, and Observe shows a preview            |
| none, deployed       | nothing: the send fails with a `MailError`               |
| `Mail.memory`        | nothing: records each message in `MailOutbox`, for tests |
| `Mail.resend({...})` | through [Resend](https://resend.com)'s HTTP API          |

After a 429, a 5xx or a network error `Mail.resend` tries twice more (`retries` changes it), then fails with a `MailError`. A send has 30 seconds in all (`timeout` changes it). Each send carries an `Idempotency-Key`, so Resend mails it once however often it is tried. The key is new for each `Mail.send`: in a Job, which can run again after a failure, pass your own with `Mail.send(mail, { idempotencyKey: `welcome/${user.id}` })`, and Resend drops a repeat for 24 hours.
