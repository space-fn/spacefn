# Jobs: uniqueness on the lock, Chains in the envelope, Failed jobs read from the Platform's queues

Jobs gain concurrency caps, Unique jobs, Chains, and Failed jobs that can be listed, retried and forgotten on every Platform. Each one is built from what the Platforms already have, with no new job store.

- **A Unique job is a lock with a required time.** Dispatch takes a `Lock` ([ADR 0027](0027-lock-capability.md)) on the Job's key. The lock is released when the Job is done (the default) or started, and always once `for` passes, so a crashed worker can't hold the key forever. KV was rejected because it is only eventually consistent. `dispatch` returns `false` for a dropped duplicate. There's no "last one wins" debouncing.
- **A Chain rides in the envelope.** Each Job carries the rest of its Chain and dispatches the next one onto that Job's own queue when it succeeds. One that is given up stops the Chain and dispatches its `catch` Job. Queue bindings aren't type-checked, because the App that runs one Job dispatches the next. A missing binding is a runtime error that leaves a Failed job, which can be retried after the fix.
- **Batches are deferred.** They need atomic counters as well as the lock, and the rest stands without them.
- **Concurrency is a Queue option** with the same meaning everywhere: at most n of the queue's Jobs at once. Node runs a batch in parallel up to n. Cloudflare and AWS cap their consumer and keep each batch sequential. AWS can't go below 2, so `concurrency: 1` there is a deploy error that points at Unique jobs.
- **Failed jobs stay on the Platform's own failed queues,** which keep them for 14 days on Cloudflare and AWS, not copied into a database.
  - On Cloudflare, each `-failed` queue gets an `http_pull` consumer through a small resource of our own, since Alchemy has none.
  - On AWS, the CLI uses `ReceiveMessage` and `StartMessageMoveTask` on the dead-letter queue.
  - `space jobs:failed`, `jobs:retry` and `jobs:forget` run with the developer's own `alchemy login` or AWS credentials. The deployed App gets no token or route for them.

## Considered options

- Copying Failed jobs into a store the App owns (a Durable Object, D1, or Observe's database): rejected for v1. It needs a consumer, a store and an authenticated route, while the queues already hold the messages. Observe may show them later.
- Unique jobs on KV: rejected, since two dispatches could both see the key as free.
- A type-level check that a Chain's queues are bound: rejected, since a Chain is a runtime value dispatched from another App.
