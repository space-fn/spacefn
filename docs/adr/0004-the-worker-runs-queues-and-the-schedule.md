# The Worker runs Queues and the schedule, not cron

Laravel Cloud's managed SQS queues don't support Bun, and a scheduled command that runs every minute wakes a sleeping cluster each time, so it never sleeps. So on **Bun** one long-running process, the **Worker** (`bun space work`, a Laravel Cloud background process or worker cluster), runs the Queue consumers and the schedule. Each schedule tick takes a **Lock** so that only one replica runs it. Queues are Effect's `PersistedQueue` on its Redis store, which already gives delays, attempts with retry delays, dead letters and deduplication (the basis of **Unique jobs**). **Failed jobs**, **Chain** state and batches live in Postgres, where eviction can't drop them and `space queue:failed` can query them. `space dev` runs the web server and the **Worker** in one process.

## Considered options

- Draining queues from a every-minute scheduled command: rejected; the cluster never sleeps, and jobs wait up to a minute.
- A Postgres queue with `SKIP LOCKED`: rejected; polling keeps Neon awake, and Valkey's blocking pops start jobs sooner.
- An App with no **Worker** can still put single entries on Laravel Cloud's scheduled commands with `bun space schedule:run <name>`. That is an escape hatch, not the default.
