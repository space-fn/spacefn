# The Worker runs Queues and the schedule, not cron

Laravel Cloud's managed SQS queues don't support Bun, and a scheduled command that runs every minute wakes a sleeping cluster each time, so it never sleeps. So on **Bun** one long-running process, the **Worker** (`bun space work`, a Laravel Cloud background process or worker cluster), runs the Queue consumers and the schedule. Each schedule tick takes a **Lock** so that only one replica runs it. Queues are spacefn's own store on Redis, which keeps delays, attempts and visibility timeouts; Jobs already own retries and dead letters, which `PersistedQueue` would take over. **Failed jobs** live in Postgres, where eviction can't drop them and `space jobs:failed` can query them. `space dev` runs the web server and the **Worker** in one process.

## Considered options

- Draining queues from a every-minute scheduled command: rejected; the cluster never sleeps, and jobs wait up to a minute.
- A Postgres queue with `SKIP LOCKED`: rejected; polling keeps Neon awake, and Valkey's blocking pops start jobs sooner.
- An App with no **Worker** can still put single entries on Laravel Cloud's scheduled commands with `bun space schedule:run <name>`. That is an escape hatch, not the default.
