# Postgres on Bun, PGlite locally

Laravel Cloud has no SQLite: replicas have their own temporary disks. The **Bun** **Platform** therefore runs every database on Postgres through `DATABASE_URL` (Neon's `-pooler` host on Laravel Cloud), and a second database through a suffixed key such as `DATABASE_URL_ANALYTICS`. When the key is unset, `space dev` and tests use PGlite, so local work needs no Docker or server. libSQL, D1 and the Durable Object driver are **Cloudflare**-only, and so are **Database sets**.

## Considered options

- MySQL as well: rejected for now; one SQL dialect keeps the query builder, migrations and tests to one target.
- libSQL kept for self-hosting on one box: rejected; the **Bun** **Platform** targets Laravel Cloud, and a second dialect for a host it doesn't target isn't worth the upkeep.
