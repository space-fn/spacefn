# Phase 4 settles background work this way

Phase 4 of the v0.12.0 spec replaced `queue()`, `cron()`, the entry's `queues` and `crons`, `Cron.make` and the App's `consumes` with Jobs, Events, the entry's `schedule` and the Mail Capability. None of the old API stays as a shim. The spec left some choices open, and some of what it asked for belongs to later phases. This records how each went.

## Jobs

- What goes on the queue is an envelope, `{ job, payload, tries, backoff }`, with `backoff` in milliseconds. The App counts tries and waits out the backoff itself, re-sending the message with a delay. The Platform's own retries are only a safety net: Cloudflare's consumer gets `maxRetries: 100`. One retry policy then holds on both Platforms, and `dispatch` can override it per message.
- `runEnvelope` settles each message as `done`, `dropped` or `{ retryIn }`. A message that isn't an envelope is dropped and logged. A Job tag that no Job of this App knows is retried: another deploy may run it.
- A batch for a queue that none of the entry's `jobs` run on fails, so it is redelivered: `No Job of this App runs on queue "x"`.
- `Model.ref(Model)` queues the row's key. The row is read again when the Job runs, and a missing row drops the Job, with a log line.
- The type check is `App.make`'s, as for every Resource ([ADR 0003](0003-apps-are-least-privilege-by-type.md)). A Job's `dispatch` needs its queue's `ResourceId`, and an entry's `jobs` needs each queue, so dispatching to or running a queue the App's `uses` leaves out fails `tsc`. With `consumes` gone, the App that runs a queue is the one whose entry lists its Jobs.
- `Payload<any>` is `any`, so a concrete Job or Event class fits `AnyJob` and `AnyEvent`.

## Events

- `Listen.to(Event, [listeners])` goes in the entry's `listen`. A Job listener is dispatched with the Event's payload, so it must take the same fields. Any other listener runs inline, in the code that dispatched the Event.
- Every listener runs even when one fails. `dispatch` then fails with a `ListenerError` that holds each failure.
- The listeners reach `dispatch` through an `EventListeners` service that the runtime builds from the entry.

## Schedule

- The schedule is the entry's `schedule`, not a Resource: `Schedule.dailyAt("03:00").run(effect)` or `.dispatch(Job, payload)`.
- `.timezone(...)` is converted to UTC when the entry loads, at deploy, because both Platforms trigger in UTC. A timezone with daylight saving time drifts by an hour until the next deploy. The spec puts that warning in `space check`. There is no such command yet, so `space doctor` gives it, as phase 7 may move it.
- A conversion that can't be expressed, such as a day of the month that a shift moves across midnight, throws at load.
- To render the queue consumers and the Cron Triggers, the deploy has to import the entry. It loads it with Vite's `runnerImport` and stubs for the client-side modules (`load-entry.ts`).

## Node

- The server runs the web process and supervises two children, `jobs` and `schedule`, restarting either one with backoff. `SPACE_ROLE` is `web`, `jobs` or `schedule`, so each can run as its own process. `space dev` runs all three in one process.
- Only one schedule process may run, or each task runs once per process.

## Mail

- Mail is a Capability. `Mailable.Class` is a Schema class with `subject`, an Effect UI `view` and an optional `text`, `to` and `from`. Its options are typed by the fields' `Type`, not by the class: typing them by the class made the base type refer to itself.
- The Platforms provide `Mail.log`. An app sends for real by adding `Mail.resend({ apiKey, from })` after `platform(manifest)`.
- The drivers are log, memory and Resend. The spec's SES and Cloudflare Email drivers are later work.
- Queued mail is a Job that calls `Mail.send`, so there is no `Mail.queue`.

## Hooks for testing (phase 6)

- `JobDispatcher` decides where `dispatch` sends. Unset, it sends to the Job's queue. A test can provide one that records Jobs or runs them inline with `runEnvelope`.
- `Mail.memory` records into `MailOutbox`.
- `testApp` doesn't wire the entry's `listen` yet, so an Event dispatched in it reaches no listener.

## Ports

- The services examples run a `RecordJob` on `Jobs` and a nightly task from `schedule`.
- In mini-shopify, opening a shop dispatches `ShopCreated`. Its listeners log the shop and queue `NotifyAdmin`, which mails `ADMIN_EMAIL` a `ShopOpenedMail`.

## Not done here

- `testApp` fakes for Jobs, Events and Mail (phase 6).
- `space check` and `make:job`, `make:event`, `make:mail` (phase 7).
- The SES and Cloudflare Email drivers.
- Workflows.
