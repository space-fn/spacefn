import { Cause, Effect, Layer, Queue, Stream } from "effect";
import { BusError } from "spacefn";
import {
	BusService as Bus,
	type BusShape,
	type PresenceEntry,
	type PresenceSignal,
	presenceTopic,
} from "spacefn/internal/runtime";

import { binding, type WorkerEnv } from "./bindings.ts";

/** The Durable Object namespace `Bus` uses; the entry exports {@link SpaceBus} for it. */
export const BUS_BINDING = "SPACE_BUS";

/** The header a joining connection names its Presence member in, as JSON. */
const MEMBER_HEADER = "x-space-member";

/** Close codes that say how a connection ended and are never sent (RFC 6455, 7.4.1). */
const UNSENDABLE_CLOSE_CODES: ReadonlySet<number> = new Set([1004, 1005, 1006, 1015]);

/**
 * One topic of the Bus: subscribers hold a WebSocket to it, and a publish is
 * sent to each of them. It uses the hibernation API, so an idle topic with open
 * subscriptions costs no duration.
 *
 * A Presence topic's connections join with their member, kept on the
 * WebSocket so it survives hibernation: the joiner gets who is there, the
 * others its join, and its close is a leave at once.
 */
export class SpaceBus {
	readonly #ctx: DurableObjectState;

	constructor(ctx: DurableObjectState, _env: unknown) {
		this.#ctx = ctx;
	}

	async fetch(request: Request): Promise<Response> {
		if (request.headers.get("upgrade") === "websocket") {
			const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
			this.#ctx.acceptWebSocket(server);
			const member = request.headers.get(MEMBER_HEADER);
			if (member !== null) {
				const entry = { conn: crypto.randomUUID(), member };
				server.serializeAttachment(entry);
				// Queued until the joiner accepts its end.
				server.send(JSON.stringify({ _tag: "Sync", entries: this.#entries() }));
				this.#send(JSON.stringify({ _tag: "Join", ...entry }), server);
			}
			return new Response(null, { status: 101, webSocket: client });
		}
		if (request.method !== "POST") return new Response(null, { status: 405 });
		this.#send(await request.text());
		return new Response(null, { status: 204 });
	}

	#entries(): readonly PresenceEntry[] {
		return this.#ctx
			.getWebSockets()
			.map((socket) => socket.deserializeAttachment() as PresenceEntry | null)
			.filter((entry) => entry !== null);
	}

	#send(message: string, except?: WebSocket): void {
		for (const socket of this.#ctx.getWebSockets()) {
			if (socket === except) continue;
			try {
				socket.send(message);
			} catch {
				// Already closing; webSocketClose cleans it up.
			}
		}
	}

	webSocketMessage(): void {
		// Subscribers only listen.
	}

	webSocketClose(socket: WebSocket, code: number, reason: string): void {
		const entry = socket.deserializeAttachment() as PresenceEntry | null;
		if (entry !== null) this.#send(JSON.stringify({ _tag: "Leave", ...entry }), socket);
		try {
			// A subscriber that left without a close frame arrives as 1005 or 1006,
			// which describe a close and can't be sent in one.
			if (UNSENDABLE_CLOSE_CODES.has(code)) socket.close();
			else socket.close(code, reason);
		} catch {
			// Already closed, or a code the runtime refuses: nothing is left to do.
		}
	}
}

const topicStub = (env: WorkerEnv, topic: string) => {
	const namespace = binding<DurableObjectNamespace>(env, BUS_BINDING, "Durable Object");
	return namespace.get(namespace.idFromName(topic));
};

/**
 * A WebSocket to `topic`'s object, read as a stream; buffered from before it
 * is accepted, so nothing sent after this returns is lost.
 */
const connect = (
	env: WorkerEnv,
	topic: string,
	operation: "subscribe" | "join",
	headers: Record<string, string> = {},
) =>
	Effect.gen(function* () {
		const fail = (cause: unknown) => new BusError({ operation, topic, cause });
		const messages = yield* Queue.unbounded<string, BusError | Cause.Done>();
		const socket = yield* Effect.acquireRelease(
			Effect.tryPromise({
				try: async () => {
					const response = await topicStub(env, topic).fetch(`https://bus/${operation}`, {
						headers: { upgrade: "websocket", ...headers },
					});
					if (!response.webSocket) throw new Error(`The Bus answered ${response.status}`);
					return response.webSocket;
				},
				catch: fail,
			}),
			(socket) => Effect.sync(() => socket.close(1000)),
		);
		socket.addEventListener("message", (event) => {
			Queue.offerUnsafe(messages, typeof event.data === "string" ? event.data : "");
		});
		socket.addEventListener("close", () => Queue.endUnsafe(messages));
		socket.addEventListener("error", (event) =>
			Queue.failCauseUnsafe(messages, Cause.fail(fail(event))),
		);
		socket.accept();
		return Stream.fromQueue(messages);
	});

/** `Bus` on {@link SpaceBus}: one object per topic, so topics scale apart. */
export const busLayer = (env: WorkerEnv): Layer.Layer<Bus> =>
	Layer.succeed(Bus, {
		publish: (topic, message) =>
			Effect.tryPromise({
				try: async () => {
					const response = await topicStub(env, topic).fetch("https://bus/publish", {
						method: "POST",
						body: message,
					});
					if (!response.ok) throw new Error(`The Bus answered ${response.status}`);
				},
				catch: (cause) => new BusError({ operation: "publish", topic, cause }),
			}),
		subscribe: (topic) => connect(env, topic, "subscribe"),
		join: (topic, member) =>
			Effect.map(
				connect(env, presenceTopic(topic), "join", { [MEMBER_HEADER]: member }),
				Stream.map((json) => JSON.parse(json) as PresenceSignal),
			),
	} satisfies BusShape);
