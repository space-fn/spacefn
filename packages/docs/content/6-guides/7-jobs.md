---
icon: clock-play
---

# Jobs, Events and the schedule

Some work shouldn't make a visitor wait: sending an email, calling a slow service, cleaning up old rows. spacefn runs it in the background:

- a **Job** runs later, on a queue, and is retried when it fails;
- an **Event** tells listeners that something happened;
- the **schedule** runs tasks at set times;
- **Mail** sends email, now or from a Job;
- a **Notification** tells a user something, by mail, in the app's bell or through a webhook.

The examples follow a todo app: a Job completes a todo, another emails its owner when it's due, and completing one posts to the team's Slack.

## Jobs

A Job runs on a queue, a Resource declared in `infra/`:

```ts [infra/queues.ts]
import { Queue } from "spacefn";

export const Todos = Queue.make("todos");
```

The Job is a class with a typed payload, the queue it runs on, and what it does:

```ts [modules/todos/jobs.ts]
import { Effect } from "effect";
import { Job, Mail, Model } from "spacefn";

import { Todos } from "#infra/queues.ts";
import { Emails } from "#infra/queue.ts";
import { User } from "#modules/users/models.ts";

import { DueMail } from "./mail.ts";
import { Todo } from "./models.ts";

/** Marks a todo done. Safe to run twice: it sets `done`, it doesn't flip it. */
export class CompleteTodo extends Job.Class<CompleteTodo>("CompleteTodo")(
	{ todo: Model.ref(Todo) },
	{ queue: Todos, tries: 5, backoff: ["10 seconds", "1 minute", "10 minutes"] },
	({ todo }) => todo.update({ done: true }),
) {}

/** Emails the owner of a todo that is due today. */
export class SendDueMail extends Job.Class<SendDueMail>("SendDueMail")(
	{ todo: Model.ref(Todo) },
	{ queue: Todos },
	({ todo }) =>
		Effect.gen(function* () {
			const user = yield* User.findOrFail(todo.userId);
			yield* Mail.send(new DueMail({ name: user.name, title: todo.title }), {
				to: user.email,
				idempotencyKey: `due/${todo.id}/${todo.dueOn}`,
			});
		}),
) {}
```

Code queues it with `dispatch`. The request answers at once, and the Job runs soon after:

```ts
yield* CompleteTodo.dispatch({ todo });
yield* CompleteTodo.dispatch({ todo }, { delay: "10 minutes", tries: 1 });
```

The entry of the App that runs it lists it in `jobs`:

```ts [app/entry.ts]
import { CompleteTodo, SendDueMail } from "#modules/todos/jobs.ts";

export default app(manifest, {
	// ...
	jobs: [CompleteTodo, SendDueMail],
});
```

The payload's fields are Schemas, and `Model.ref(Todo)` for a row: the row is queued by its key and read again when the Job runs, so the Job sees it as it is then. If it was deleted in between, the Job is dropped, with a line in the log. The payload is encoded when it is dispatched, so a bad one fails there and not later.

Rules worth knowing:

- The App that dispatches lists the queue in `uses`, in `infra/app.ts`. Dispatching to a queue it doesn't use, or listing a Job whose queue it doesn't use, is a type error at `App.make`.
- A failing Job is retried until it has run `tries` times (default 3), then given up: moved to the queue's failed queue and logged. A run that never finished, because its process died, counts as a try too. A payload that doesn't fit the Job's fields (one queued before a deploy changed them) fails the same way every time, so it is moved to the failed queue on its first run. `backoff` is the wait before each retry: one duration, or one per retry with the last repeated. `dispatch` can override both, and `delay` holds the first run back. A `delay` past the Platform's own limit (12 hours on Cloudflare, 15 minutes on AWS) still works for a Job: it is sent again, delayed, until it is due.
- A run longer than the Job's `timeout` (default 1 minute) is interrupted and counts as failed, so one stuck Job doesn't hold up its queue. On AWS a run also ends with the Function's own timeout of 30 seconds.
- Dispatched inside `Db.transaction`, a Job is sent once the transaction commits, so its worker finds the rows, and not at all when it rolls back. This goes for Jobs that listen to an Event too. If the send fails after the commit, the request fails while the rows stay.
- The handler gets the run as a second argument: `run.attempts` is 1 on the first, `run.id` identifies the message in logs.
- Several Jobs can share a queue. Delivery is at least once on every Platform, so a Job may run twice: make its handler safe for that. The same Job dispatched twice is queued twice, unless it is a Unique job (below). Where a second run would do harm (a charge, an email), have the handler check first, with a row or a `Kv` key it writes when done, or pass an `idempotencyKey` as `SendDueMail` does.

On Cloudflare the queue is a Cloudflare Queue, named `<stack>-<stage>-<name>`, consumed by the Worker of the App whose entry lists its Jobs. On Node it is a table in the state database, and the jobs process runs it, one Job of a queue at a time unless the queue sets `concurrency`: a slow Job holds back the ones behind it on its queue, and another jobs process on the same state database adds a second at a time. A message whose process died is delivered again about a minute later.

### Concurrency

A queue can cap how many of its Jobs run at once, for an API with a rate limit or a database that takes so many connections:

```ts [infra/queues.ts]
export const Thumbnails = Queue.make("thumbnails", { concurrency: 5 });
```

Without it, each Platform runs as many as it likes. With it:

- **Node** runs up to 5 of a batch side by side, and claims at least 5 messages at a time. Each jobs process has its own 5.
- **Cloudflare** runs up to 5 batches at once, each batch one message after another (the consumer's `maxConcurrency`).
- **AWS** runs up to 5 batches at once, each one message after another (the event source's maximum concurrency). Lambda can't go below 2, so `concurrency: 1` stops the deploy: to run one Job per key at a time, make it a Unique job instead.

### Unique jobs

A Unique job drops a second dispatch with the same key while the first is queued or running: a shop synced once, however often it is asked for.

```ts [modules/shops/jobs.ts]
export class SyncShop extends Job.Class<SyncShop>("SyncShop")(
	{ shopId: Schema.String },
	{ queue: Sync, unique: { key: ({ shopId }) => shopId, ttl: "10 minutes" } },
	({ shopId }) => syncShop(shopId),
) {}

const sent = yield* SyncShop.dispatch({ shopId }); // false: a duplicate, dropped
```

`dispatch` takes a [Lock](./6-services.md#lock) on the key, and returns `false` without queuing anything when another holds it. The Lock is freed:

- when the Job is done, whether it succeeded or was given up (the default, `until: "done"`). Not between tries: a retry still holds it.
- when the Job starts, with `until: "started"`, so a dispatch while it runs is queued again.
- always once `ttl` passes, so a worker that died can't keep it. `ttl` is required: make it longer than the Job takes, retries included.

There is no "last one wins": the second dispatch is dropped, not the first. Dispatched inside `Db.transaction`, the Lock is taken at once and the Job sent after the commit; a rollback leaves the Lock until `for` passes.

### Chains

A Chain runs Jobs one after another: the next is queued only once the one before it succeeds.

```ts [modules/orders/actions.ts]
yield* Job.chain([new PackOrder({ order }), new ChargeOrder({ order }), new ShipOrder({ order })], {
	catch: new CancelOrder({ order }),
});
```

Only the first Job is queued by `Job.chain`; the rest of the Chain rides along in its message. When a Job succeeds, its consumer queues the next on that Job's own queue, so each Job can be on a different queue. When one is given up (or dropped, because its rows are gone), the Chain stops there and `catch` is queued instead. The Job given up is kept as a [Failed Job](#failed-jobs) like any other.

- The App that calls `Job.chain` needs the first Job's queue in its `uses`. The App that consumes a Job needs the next Job's queue as well, to queue it. When it is missing, queuing the next fails: the Job runs again, and once it is out of tries it is given up as a Failed Job, with the error. Add the binding, deploy, and retry it.
- A Job whose next one couldn't be queued runs again, so make Jobs in a Chain safe to run twice.
- Payloads are encoded when the Chain is made, so a bad one fails `Job.chain`, before anything is queued.
- A Unique job can't be in a Chain: `Job.chain` throws. The Chain doesn't take its Lock.

### Failed Jobs

A Job that is given up is kept on a queue of its own, which nothing consumes: `todos-failed` for the queue `todos`. Why keep it? So you can read the error, fix the bug, and run it again. Its message is the Job as it was queued, plus `failed`: when, after how many tries, and the error. So `Queue.make` refuses a name ending in `-failed`.

Where they are read and retried depends on the Platform. On each, `space jobs:forget <id>` deletes one for good, once it isn't worth running, and `space jobs:forget --queue todos` all of one queue.

- **Node**, and `space dev`: `space jobs:failed` lists them, with each one's id, queue, Job and error. `space jobs:retry --id <id>` sends one back to its queue to run from its first try; `--queue todos` sends back all of one queue, `--all` every one. Both read the state database that `space` finds from where it runs, so on a server run them there, with the App's `.env`.
- **Cloudflare**: the queue `<stack>-<stage>-todos-failed`, kept 14 days, the longest Cloudflare keeps a message. `space jobs:failed --stage prod` lists them and `space jobs:retry --stage prod` sends them back, with the same flags as on Node. They use your `alchemy login`, not the App: the deployed Worker has no token or route for its failed Jobs. Reading leaves each message on the queue, hidden from other reads for a few seconds. Cloudflare counts each read as a try, though, and drops a message read 100 times, so don't list them in a loop. A retry sends the Job to `todos` first, then takes it off the failed queue: if the command stops between the two, the Job can run twice.
- **AWS**: the SQS queue `<stack>-<stage>-todos-failed`, kept for 14 days. `space jobs:failed --stage prod`, `jobs:retry` and `jobs:forget` work as on Cloudflare, with your own AWS credentials (`AWS_PROFILE`, SSO or the `AWS_*` variables) in `AWS_REGION`. Reading hides each message from other reads for a few seconds and leaves it on the queue. Retrying a whole queue starts an SQS message move task, which sends the Jobs back in the background, as a redrive in the SQS console does; one `--id` is sent back, then deleted, so it can run twice if the command stops between the two.

## Events

An Event is something that happened. It has fields as a Job does, but no handler: the App decides what listens. Why not call the code directly? The code that completes a todo then doesn't need to know about Slack, stats or anything added later.

```ts [modules/todos/events.ts]
import { Event, Model } from "spacefn";

import { Todo } from "./models.ts";

export class TodoCompleted extends Event.Class<TodoCompleted>("TodoCompleted")({
	todo: Model.ref(Todo),
}) {}
```

```ts
yield* TodoCompleted.dispatch({ todo });
```

A listener that is a Job runs in the background, like any Job. This one uses the `Slack` service from [Your own services](6-services.md#your-own-services):

```ts [modules/todos/notify.ts]
import { Job, Model } from "spacefn";

import { Todos } from "#infra/queues.ts";
import { Slack } from "#lib/slack.ts";

import { Todo } from "./models.ts";

/** Tells the team's Slack channel a todo is done. */
export class PostToSlack extends Job.Class<PostToSlack>("PostToSlack")(
	{ todo: Model.ref(Todo) },
	{ queue: Todos },
	({ todo }) => Slack.post(`Done: ${todo.title}`),
) {}
```

The listeners are in the entry's `listen`:

```ts [app/entry.ts]
import { Effect } from "effect";
import { Listen } from "spacefn";

import { TodoCompleted } from "#modules/todos/events.ts";
import { PostToSlack } from "#modules/todos/notify.ts";

export default app(manifest, {
	// ...
	jobs: [PostToSlack],
	listen: [
		Listen.to(TodoCompleted, [PostToSlack, ({ todo }) => Effect.log(`Todo ${todo.id} done`)]),
	],
});
```

A Job listener is queued with the Event's payload, so it must take the same fields. Any other listener, an Effect or a function of the Event, runs inline in the code that dispatched it. Every listener runs even when one fails; then `dispatch` fails with a `ListenerError` that holds each failure. The payload is checked against the Event's fields first: one that doesn't fit is a defect, and no listener runs.

## The schedule

The entry's `schedule` lists what runs when. The todo app clears finished todos every night, and each morning queues a Job that sends the day's due-date emails:

```ts [modules/todos/jobs.ts]
/** Queues a SendDueMail for each open todo due today. */
export class SendDueMails extends Job.Class<SendDueMails>("SendDueMails")(
	{},
	{ queue: Todos },
	() =>
		Effect.gen(function* () {
			const today = new Date().toISOString().slice(0, 10);
			const due = yield* Todo.query()
				.where(Model.and(Todo.dueOn.eq(today), Todo.done.eq(false)))
				.get();
			yield* Effect.forEach(due, (todo) => SendDueMail.dispatch({ todo }));
		}),
) {}
```

```ts [app/entry.ts]
import { Schedule } from "spacefn";

import { SendDueMails } from "#modules/todos/jobs.ts";
import * as Todos from "#modules/todos/todos.ts";

export default app(manifest, {
	// ...
	jobs: [SendDueMails],
	schedule: [
		Schedule.dailyAt("03:00").run(Todos.clearDone),
		Schedule.dailyAt("08:00").timezone("Asia/Yangon").dispatch(SendDueMails, {}),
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

Mail is a Capability. A **Mailable** is a Schema class with a subject and a view, written with Effect UI. Its fields are what the email needs, so the type checker catches a missing name:

```ts [modules/todos/mail.ts]
import { Schema } from "effect";
import { Mailable } from "spacefn";

export class DueMail extends Mailable.Class<DueMail>("DueMail")(
	{ name: Schema.String, title: Schema.String },
	{
		subject: (mail) => `Due today: ${mail.title}`,
		view: (h, mail) => h.div([h.h1(`Hi ${mail.name}`), h.p(`"${mail.title}" is due today.`)]),
		text: (mail) => `Hi ${mail.name}, "${mail.title}" is due today.`,
	},
) {}
```

`Mail.send(new DueMail({ ... }), { to })` renders it and sends it now. The recipients are the options' `to`, one address or a list; the sender is the driver's `from` unless they give `from`. To send it later, see [Sending later](#sending-later).

An address is `ada@example.com` or `Ada <ada@example.com>`. A recipient or sender that is anything else, and a subject with a line break in it, fail the send with a `MailError` before a driver sees them, so text a user typed can't add a header or a recipient.

Until you add a driver, the Platforms send nothing: in `space dev` each message is logged and shown on Observe's Mail screen, and in a deployed App each send fails with a `MailError`, so a mail that went nowhere is never taken for one that left. Add a driver after `platform(manifest)` in the entry's `services` to send for real:

```ts [app/entry.ts]
import { MailDriver } from "spacefn";

import { ResendKey } from "#infra/env.ts";

export default app(manifest, {
	services: [
		platform(manifest),
		resources(manifest),
		telemetry(manifest),
		// Uses the HttpClient that platform(manifest) gives.
		MailDriver.resend({ apiKey: ResendKey, from: "Todos <hello@example.com>" }),
	],
});
```

| Driver                                | Sends                                                    | Runs on               | Attachments up to |
| ------------------------------------- | -------------------------------------------------------- | --------------------- | ----------------- |
| `MailDriver.log`                      | nothing: logs the recipients and subject                 | any                   | any size          |
| none, in `space dev`                  | nothing: logs it, and Observe shows a preview            | any                   | any size          |
| none, deployed                        | nothing: the send fails with a `MailError`               | any                   |                   |
| `MailDriver.memory`                   | nothing: records each message in `MailOutbox`, for tests | any                   | any size          |
| `MailDriver.resend({...})`            | through [Resend](https://resend.com)'s HTTP API          | any                   | 28 MiB            |
| `MailDriver.cloudflare(Outgoing)`     | through Cloudflare Email Service, from a Mailer          | Cloudflare            | 18 MiB            |
| `MailDriver.ses(Outgoing)`            | through Amazon SES, from a Mailer                        | any; AWS needs no key | 28 MiB            |
| `MailDriver.smtp({ host, from, ...})` | through an SMTP server                                   | Node, AWS             | 18 MiB, or yours  |

The drivers were `Mail.log`, `Mail.resend` and so on; those names still work, deprecated, for one minor version.

After a 429, a 5xx or a network error `MailDriver.resend` tries twice more (`retries` changes it), then fails with a `MailError`. A send has 30 seconds in all (`timeout` changes it). Each send carries an `Idempotency-Key`, so Resend mails it once however often it is tried. The key is new for each `Mail.send`: in a Job, which can run again after a failure, pass your own, as `SendDueMail` does with ``idempotencyKey: `due/${todo.id}/${todo.dueOn}` ``, and Resend drops a repeat for 24 hours.

The limit counts a mail's attachments before base64 grows them by a third. A mail over its driver's fails at render with a `MailError` that names the file that takes it over, and the limit, before anything is sent.

### Recipients and attachments

Beside `to`, the send options take `cc` and `bcc`, and a Mailable's class options take `replyTo`, each one address or a list. Every address gets the same check as `to`. A Bcc recipient gets the mail, but no header names them. Cloudflare takes one Reply-To address, so `MailDriver.cloudflare` fails a mail with more.

```ts
yield* Mail.send(new ExportMail({ key }), { to: user.email, cc: "archive@example.com" });
```

`attachments` lists the files to send with it, read when it is rendered:

```ts [modules/todos/mail.ts]
import { Schema } from "effect";
import { Mail, Mailable } from "spacefn";

import { Exports } from "#infra/bucket.ts";

export class ExportMail extends Mailable.Class<ExportMail>("ExportMail")(
	{ key: Schema.String },
	{
		replyTo: () => "help@example.com",
		subject: () => "Your todos",
		view: (h) => h.p("Your todos are attached."),
		attachments: (mail) => [
			Mail.attach({ filename: "readme.txt", content: "Open todos.csv in any spreadsheet." }),
			Mail.attachFrom(Exports, mail.key, { filename: "todos.csv", contentType: "text/csv" }),
		],
	},
) {}
```

`Mail.attach` takes bytes, or a string sent as UTF-8. `Mail.attachFrom` reads the object from a Bucket, so `Mail.send` then needs the Bucket too, and a missing object fails the send. Observe's Mail screen lists each mail's Cc and attachments.

### Mailers

`MailDriver.cloudflare` and `MailDriver.ses` send from your own domain, which a **Mailer** declares, in `infra/`, with a name of its own. List it in the App's `uses`:

```ts [infra/mail.ts]
import { Mailer } from "spacefn";

export const Outgoing = Mailer.make("outgoing", { domain: "mail.example.com" });
```

```ts [app/entry.ts]
import { Outgoing } from "#infra/mail.ts";

export default app(manifest, {
	services: [
		platform(manifest),
		resources(manifest),
		// On Cloudflare:
		MailDriver.cloudflare(Outgoing),
		// On AWS, or anywhere with the AWS_* variables:
		// MailDriver.ses(Outgoing),
	],
});
```

The sender is `no-reply@<domain>` unless the driver's `from` or the Mailable's names another, which must be on the Mailer's domain. `Mail.sender({ domain })`, the old way to declare one, still works, deprecated, for one minor version. Deploying a Mailer:

- On Cloudflare, it turns on Email Service sending for the domain, in the zone it belongs to, and gives the App a `send_email` binding.
- On AWS, it creates an SES email identity for the domain and lets the Function's role send from it. Add the identity's DKIM records to your DNS yourself, and ask AWS to move the account out of the SES sandbox to mail anyone.

`MailDriver.ses` signs its requests with the `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN` variables, and sends in `AWS_REGION`. Lambda sets them from the Function's role. Anywhere else, pass `region` and `credentials`.

`MailDriver.smtp` needs no Mailer: it signs in to any SMTP server, such as your provider's or a local Mailpit. It speaks TLS from the start on port 465, upgrades with STARTTLS elsewhere and fails when the server can't, and won't send a password without TLS. It needs `node:net`, so it doesn't run on Cloudflare.

```ts [app/entry.ts]
MailDriver.smtp({
	host: "smtp.example.com",
	auth: { user: "todos", password: SmtpPassword },
	from: "Todos <hello@example.com>",
});
```

Resend takes an idempotency key; Cloudflare, SES and SMTP don't. With them, a send that is tried again after its answer was lost may mail twice.

### Sending later

A Mailable that names a queue in its class options can be sent later:

```ts [modules/todos/mail.ts]
import { Todos } from "#infra/queue.ts";

export class DueMail extends Mailable.Class<DueMail>("DueMail")(
	{ name: Schema.String, title: Schema.String },
	{ queue: Todos, subject: (mail) => `Due today: ${mail.title}`, view: (h, mail) => h.p(mail.title) },
) {}
```

```ts
yield* Mail.queue(new DueMail({ name, title }), { to: user.email, delay: "10 minutes" });
```

`Mail.queue` encodes the mail's fields and queues them with its recipients; a Job renders and sends it when it runs. `space gen` builds that Job, one per queue the Mailables name, and the App that uses the queue runs it: there is nothing to list in `jobs`. The options take `to`, `cc`, `bcc`, and `delay` and `tries` like a Job's `dispatch`. Each send's idempotency key is the queue message's id, so Resend mails it once however often the Job runs. `Mail.queue` on a Mailable whose class names no queue is a type error. `Mail.send` sends any Mailable now, queue or not.

`space make:mailable <Name> --queued` writes a Mailable that names the queue of `infra/queue.ts` (`--queue` picks one of several). `make:mail` is its old name, deprecated.

### Receiving mail

An **Inbox** takes mail sent to its addresses and hands each one to a handler. Declare it in `infra/` on a subdomain of its own, whose MX records become the Inbox's:

```ts [infra/mail.ts]
import { Inbox } from "spacefn";

export const Support = Inbox.make("support", {
	domain: "in.example.com",
	addresses: ["help@in.example.com", "billing@in.example.com"],
});
```

Its handler goes in the entry's `inboxes`:

```ts [app/entry.ts]
import { Effect } from "effect";

import { Support } from "#infra/mail.ts";

const support = Support.handle((mail) =>
	Effect.gen(function* () {
		if (mail.auth.dmarc !== "pass") return yield* mail.forward("triage@example.com");
		yield* Tickets.open({ from: mail.from, subject: mail.subject, text: mail.text ?? "" });
		yield* mail.reply(new Acknowledged({ subject: mail.subject }));
	}),
);

export default app(manifest, { services: [...], inboxes: [support] });
```

The handler gets the mail parsed: `from`, `to`, `subject`, `text`, `html`, `attachments`, `headers`, and `recipient`, the Inbox address it was delivered to. `help+order-7@in.example.com` reaches the `help@` handler, with the `+order-7` still in `recipient`. `From` alone can be forged, so `auth` gives the receiving server's SPF, DKIM and DMARC verdicts from `Authentication-Results`.

- `mail.reply(mailable)` sends a Mailable to the sender through the App's Mail driver with `In-Reply-To` and `References`, so it joins the sender's thread. `Mail.send` takes `inReplyTo` and `references` too.
- `mail.forward(address)` sends it on as it is. On Cloudflare the address must be a verified destination.
- `mail.reject(reason)` bounces it to the sender.

Each mail's original bytes are kept first, in a bucket the Inbox brings along (`inbox-support` here), under `<date>/<id>.eml`: `mail.key` names the object, and `mail.raw` reads them. Mail to an address no Inbox lists bounces with "No such address". A handler that fails is logged with its trace, and the mail isn't bounced: the sender's server would only send it again.

`apex: true` receives on the zone itself (`example.com`). Its MX records then send every mail of the domain to the Inbox, so mail to the people there stops reaching them; without it, an Inbox on a zone's own domain fails the deploy.

`Mail.inbox(...)` is the deprecated old name of `Inbox.make(...)`. Deploying an Inbox:

- On Cloudflare, it turns on Email Routing for the zone, and for the subdomain when the Inbox has one, and routes each address to the App's Worker. The Worker's `email` handler runs the Inbox's handler.
- On AWS, it adds an SES receipt rule per Inbox. The rule stores each mail in the Inbox's bucket under `incoming/` and invokes the App's Function, which runs the handler and then deletes that copy. The deploy also verifies the domain as an SES identity and makes the stage's rule set the active one. Add the identity's DKIM records yourself, plus an MX record pointing the domain at `inbound-smtp.<region>.amazonaws.com`. Some limits:
  - SES receives mail only in some regions. Deploying an Inbox anywhere else stops with `DEPLOY_INBOX_REGION`.
  - An account has one active rule set per region, so give one stage per region the Inboxes.
  - SES has already accepted the mail when the handler runs. `mail.forward` fails with an `InboxError`, and `mail.reject` (or mail to an unknown address) is only logged, not bounced.

In `space dev` the App takes test mail at `POST /_space/inbox?to=<address>&from=<address>`, whose body is a raw message, and answers with what the handler did. Observe's Mail screen has a form that sends one:

```sh
curl -X POST "http://localhost:5173/_space/inbox?to=help@in.example.com" --data-binary @hello.eml
```

## Notifications

A **Notification** tells a **Recipient**, a row such as a `User`, that something happened, through one or more **Deliveries**:

| Delivery   | What it does                                                | Needs                     |
| ---------- | ----------------------------------------------------------- | ------------------------- |
| `mail`     | sends a Mailable with `Mail.send`                           | a Mail driver             |
| `database` | stores a row the Kit's bell shows, and tells the open bells | the `notifications` table |
| `webhook`  | POSTs JSON to a URL; Slack is a `webhook` with a body       | an `HttpClient`           |

A Notification class is declared like a Job: its fields are Schemas and `Model.ref`s. `recipient` is the Recipient's Model, and it types `to` in every formatter:

```ts [modules/todos/notifications.ts]
import { Config } from "effect";
import { Model, Notification } from "spacefn";

import { User } from "#modules/users/models.ts";

import { DueMail } from "./mail.ts";
import { Todo } from "./models.ts";

export class TodoDue extends Notification.Class<TodoDue>("TodoDue")(
	{ todo: Model.ref(Todo) },
	{
		recipient: User,
		queue: Emails,
		// Asked at send time: a user's preferences are a condition here.
		deliveries: (n, to) => (to.wantsMail ? ["mail", "database"] : ["database"]),
		// Sent to the Recipient's email field.
		mail: (n, to) => new DueMail({ name: to.name, title: n.todo.title }),
		database: (n) => ({ title: `Due today: ${n.todo.title}`, href: `/todos/${n.todo.id}` }),
		webhook: (n) => ({
			url: Config.Redacted("SLACK_WEBHOOK_URL"),
			body: { text: `"${n.todo.title}" is due today` },
		}),
	},
) {}
```

`deliveries` defaults to every Delivery the Notification formats. `space make:notification TodoDue --recipient User --queued` writes one; add `--table` the first time, for the migration of the `notifications` table.

### Sending

```ts
yield* Notification.queue(new TodoDue({ todo }), { to: user });
```

`Notification.queue` sends it later, on the queue its class names, through a Job that `space gen` builds, one per queue, and that the App using the queue runs: there is nothing to list in `jobs`. It dispatches one run of that Job per Delivery that `deliveries` picks, so each is retried on its own: a webhook that fails doesn't send the mail again. A run that is tried again does nothing twice. The mail goes out under the idempotency key `<notification id>/mail`, the stored row is keyed by the notification's id, and the webhook carries an `Idempotency-Key` of `<notification id>/webhook`. Inside `Db.transaction` the runs are queued once it commits. A Notification whose Recipient or `Model.ref` row is gone by the time it runs is dropped with a warning.

`Notification.queue` on a Notification whose class names no queue is a type error. `Notification.send(n, { to: user })` skips the queue: it runs every Delivery now, and then fails with a `NotificationError` for the first that failed.

### The bell

The `database` Delivery stores rows in the `notifications` table of the Recipient's database. `Notification` reads them back for one Recipient:

| Call                                                 | Does                                                                                |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `Notification.unread(user)`                          | the unread ones, newest first: `{ id, type, title, body?, href?, icon?, at, read }` |
| `Notification.list(user, { page, perPage })`         | one page of all of them, read or not, newest first, as a Paginated result           |
| `Notification.markRead(user, id)`                    | marks one read; an id of another Recipient's does nothing                           |
| `Notification.markAllRead(user)`                     | marks all of them read                                                              |
| `Notification.prune(User, { olderThan: "30 days" })` | deletes read ones older than that; schedule it yourself                             |
| `Notification.topic(user)`                           | the user's live topic, for a Query's `refreshOn`                                    |

Storing or marking one tells the Recipient's topic on the [Bus](6-services.md#bus), so a live Query that watches it updates the open bells at once; see [Pages](3-pages.md#live-queries).

`list` is for the bell's "see all" page. It reads through the ORM's [`paginate`](5-database.md#pagination), so it gives `{ rows, total, page, perPage, pages }`, which a pager needs:

```ts
const page = yield* Notification.list(user, { page: 2, perPage: 20 });
```

In tests, `app.notifications.sent(TodoDue)` lists each one sent or queued, with its `to` and the `deliveries` picked; see [Testing](9-testing.md).
