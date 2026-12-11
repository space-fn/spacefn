# The Bun Capabilities run on Effect's Redis

On **Bun**, Kv, Cache, Lock, RateLimitStore, Queue, Bus and Presence are built on `effect/persistence`, not on Bun's Redis client directly. Its `Redis` service is the client-agnostic interface (`send`, `eval` scripts, `subscribe`, `reserve`). `@effect/platform-bun`'s `BunRedis` provides it from Bun's built-in `RedisClient` against `REDIS_URL` (Laravel Cloud's Valkey), and `@effect/platform-node`'s `NodeRedis` is the drop-in alternative. Where Effect already has the Capability, spacefn wraps it: `PersistedQueue` for Queue, `RateLimitStore` for RateLimitStore, and `Persistence` for Kv and Cache, each with Redis, memory and SQL stores. Lock, Bus and Presence are spacefn's own code over the same `Redis` service. When `REDIS_URL` is unset, as in `space dev` and tests, each Capability uses Effect's memory store. This replaces the libSQL State database.

## Considered options

- Calling Bun's `RedisClient` directly from each Capability: rejected, as it ties every Capability to one client.
- spacefn's own Redis-shaped interface: rejected once Effect turned out to ship one, with Bun and Node clients.
- Widening the public `Kv` Capability to all these primitives: rejected. Apps keep the small get, set and delete `Kv`, and the `Redis` service stays reachable as the **Native client** (ADR 0007).
