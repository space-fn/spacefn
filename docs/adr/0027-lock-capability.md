# Lock is its own Capability, with one Durable Object per key on Cloudflare

Unique jobs and Apps need a lock that one call takes and another releases. It's a `Lock` service, not part of `Cache`, because `Cache` sits on Kv, and Kv on Cloudflare is only eventually consistent, so two holders could both see a key as free.

- **A Lock is declared once, `Lock.make(name, { key?, ttl })`, and used through that value** ([ADR 0029](0029-names-are-declared-once.md)). `acquire(key)` returns `Option<{ token }>`. `release(key, token)` releases the lock only for its holder. `with({ wait? })(effect)` fails at once with `LockTaken` unless `wait` is given. `ttl` is required. An expired lock is free for anyone, so a crashed holder can't keep it.
- **On Cloudflare, each key is its own `SpaceLock` Durable Object** (`idFromName(key)`), a new class beside `SpaceRateLimiter`. Merging into or renaming the RateLimiter's class would need a Durable Object migration, and per-key instances don't contend with each other.
- **On Node, it's a `locks` row on the state database. On AWS, it's a conditional put on the existing KV table** under a `lock:` prefix. Neither needs new infra.

## Considered options

- `Cache.withLock` on Kv: rejected, since Kv can't give one source of truth on Cloudflare.
- Extending `SpaceRateLimiter` with lock routes: rejected. One class doing two jobs is muddled, and the name would no longer fit.
