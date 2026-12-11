# Realtime over Valkey, not managed Reverb

On **Bun**, **Channels** are served by the App's own web processes (Effect RPC by default, or SSE or WebSocket through `@effect/platform-bun`'s server). Messages fan out across replicas through publish and subscribe on Effect's `Redis` service, and **Presence** lives in Valkey hashes kept fresh by heartbeats. Laravel Cloud's managed Reverb speaks the Pusher protocol. Using it would mean a second client protocol beside **Cloudflare**'s, a separate paid resource, and **Channel** `access` checks moved into a Pusher auth endpoint, all for scaling that Valkey fan-out already gives.

## Consequences

- Laravel needs Reverb because PHP-FPM answers a request and exits, so it can't hold a connection open. A Bun process is long-running and can, so no separate server is needed.
- SSE is the default transport, because Cloud documents open SSE streams as in-flight requests: they pass its proxy and keep a sleeping environment awake. Cloud doesn't document WebSocket upgrades through its proxy, so WebSocket stays opt-in until a deploy proves it.
- Requests aren't documented as sticky and deploys end old replicas with SIGTERM, so clients reconnect and resume, and no state lives in one replica's memory.
