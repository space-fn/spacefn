# Channels: Effect RPC by default, SSE and WebSocket by choice, on the Bus

Apps get typed Channels with Presence. A Channel rides the Bus that live Queries already use, which works across processes on Cloudflare and Node, and the App picks its transport per Channel.

- **Three transports, one Channel type.** `transport` is `"rpc"` (the default), `"sse"` or `"websocket"`.
  - `"rpc"` is the Effect RPC stream live Queries use, so Effect UI Pages get it with no new client.
  - `"sse"` is a `text/event-stream` GET at `/_space/channels/<name>`, for `EventSource`, Datastar and clients that aren't Effect.
  - `"websocket"` is the only one that takes messages from the client, through `incoming` and `receive`. It runs on the Channel's Durable Object on Cloudflare and as an upgrade on the same port on Node and Bun.
- **Anything going up is a Command,** except on a WebSocket Channel. WebSocket is for frequent or binary client messages and low latency upward, not the default.
- **Messages aren't stored.** After a reconnect, the client gets a typed `Reconnected` and refetches what it shows. There's no replay or `toOthers` in v1.
- **Access is checked once, at subscribe or connect.** A revoked user keeps the stream until it closes.
- **AWS has no Channels in v1.** A Lambda's response is buffered, so `space check` and deploy fail on an AWS App that uses one. API Gateway WebSockets is deferred.
- **Several Node instances fan out through the state-database Bus,** with no Redis. Postgres `LISTEN/NOTIFY` may replace the polling later.

## Considered options

- WebSockets everywhere: rejected as the default. They need an upgrade path on each Platform and API Gateway on AWS, while most Channels only send down.
- SSE only: rejected. Effect UI Pages already have an RPC stream, and some uses need a way up.
- Moving live Queries to SSE: dropped. Effect RPC streams already do the job.
