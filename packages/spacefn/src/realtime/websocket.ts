/**
 * `"websocket"` Channels: an upgrade of the GET at `/_space/channels/<path>?<params>`.
 * Each broadcast goes down as its JSON in a text frame, and each text frame
 * the client sends is decoded with `incoming` and given to `receive`. A
 * `"binary"` Channel's go both ways as bytes in binary frames.
 *
 * The App admits the subscriber and opens a {@link SocketSession} as it would
 * answer the GET; the server it runs on (Bun, Bun or the Worker) then
 * upgrades the connection on the same port and plugs the socket in.
 */
import { Cause, Effect, Queue, Schema, Scope, Stream } from "effect";
import { HttpServerResponse } from "effect/http";

import { Bus } from "../services/bus.ts";
import type { User } from "../ui/access.ts";
import {
	channelTopic,
	DEFAULT_MAX_FRAME_BYTES,
	messageCodec,
	type AnySocketContext,
	type ChannelConnection,
	type ChannelInfo,
} from "./channel.ts";
import { channelMessages } from "./subscribe.ts";

/** The header of the App's answer that names the session to upgrade to. Never sent to the client. */
export const SOCKET_HEADER = "x-space-socket";

/** How long a session waits for its server to upgrade the connection. */
const CLAIM_MILLIS = 30_000;

/** How many frames a session holds while `receive` works through them. One more closes the socket. */
export const MAX_PENDING_FRAMES = 64;

/** Close codes a session sends (RFC 6455, 7.4.1). */
const NORMAL = 1000;
const UNSUPPORTED_DATA = 1003;
const INVALID_PAYLOAD = 1007;
const POLICY_VIOLATION = 1008;
const TOO_BIG = 1009;

const encoder = new TextEncoder();
/** The UTF-8 length of `text` is over `max`; it is at most three bytes a UTF-16 unit. */
const overBytes = (text: string, max: number) =>
	text.length * 3 > max && encoder.encode(text).length > max;

/**
 * Starts a broadcast one connection sent to the others, on the Bus:
 * `#<connection id>#<message JSON>`. No JSON starts with it.
 */
const FROM = "#";

/** A server's WebSocket, as a session uses it: text frames as strings, binary as bytes. */
export interface ChannelSocket {
	readonly send: (frame: string | Uint8Array) => void;
	readonly close: (code?: number, reason?: string) => void;
}

/** A subscriber the App let in, waiting for its socket. */
export interface SocketSession {
	/** The upgrade is done: broadcasts start going down `socket`. */
	readonly open: (socket: ChannelSocket) => void;
	/** A frame from the client: text as a string, binary as bytes. */
	readonly message: (frame: string | Uint8Array) => void;
	/** The connection closed, or never opened: leaves the Channel. */
	readonly close: () => void;
}

/**
 * Kept on `globalThis`, so the App and its server share it even when a bundle
 * has two copies of this module.
 */
const sessions = ((globalThis as Record<symbol, Map<string, SocketSession> | undefined>)[
	Symbol.for("spacefn/ChannelSockets")
] ??= new Map());

/**
 * The session the App's answer asks to upgrade to, taken once. A server
 * calls it on every answer, and upgrades when there is one.
 */
export const claimSocket = (response: Response): SocketSession | undefined => {
	const token = response.headers.get(SOCKET_HEADER);
	if (token === null) return undefined;
	const session = sessions.get(token);
	sessions.delete(token);
	return session;
};

/**
 * Opens a session for a subscriber `admit` let in: subscribed (and joined, on
 * a Presence Channel) before it answers, so nothing broadcast after is missed.
 * It lives, with the request's services, until the socket closes.
 */
/** The close code for a server going down for a restart, after which a client connects again. */
const SERVICE_RESTART = 1012;

export const openSocket = (
	info: ChannelInfo,
	params: Readonly<Record<string, string>>,
	user: User | undefined,
) =>
	Effect.gen(function* () {
		const context = yield* Effect.context<any>();
		const scope = yield* Scope.make();
		const run = Effect.runForkWith(context);
		const messages = yield* channelMessages(info, params, user).pipe(Scope.provide(scope));
		const incoming = yield* Queue.dropping<string | Uint8Array>(MAX_PENDING_FRAMES);
		const maxFrameBytes = info.maxFrameBytes ?? DEFAULT_MAX_FRAME_BYTES;
		const binary = info.frames === "binary";
		const token = crypto.randomUUID();
		const topic = channelTopic(info.path, params);
		let socket: ChannelSocket | undefined;
		const codec = messageCodec(info.messages);
		const encode = (message: unknown) => Effect.orDie(Schema.encodeEffect(codec)(message));
		const bytesOf = Schema.decodeSync(codec) as (json: string) => Uint8Array;
		const decode: (frame: string | Uint8Array) => Effect.Effect<unknown, unknown> = binary
			? Effect.succeed
			: info.incoming
				? (Schema.decodeEffect(messageCodec(info.incoming)) as (
						frame: string | Uint8Array,
					) => Effect.Effect<unknown, unknown>)
				: () => Effect.fail("This Channel takes no messages");
		const receive = info.receive ?? (() => Effect.void);
		let closed = false;
		const sendNow = (frame: string | Uint8Array) => {
			if (!closed) socket?.send(frame);
		};
		/** A broadcast from the Bus, as it goes down: not back to the connection that sent it. */
		const deliver = (payload: string) => {
			let json = payload;
			if (payload.startsWith(FROM)) {
				const end = payload.indexOf(FROM, 1);
				if (payload.slice(1, end) === token) return;
				json = payload.slice(end + 1);
			}
			sendNow(binary ? bytesOf(json) : json);
		};
		const connection: ChannelConnection<unknown, unknown> = {
			id: token,
			state: info.state?.(),
			send: (message) =>
				binary
					? Effect.sync(() => sendNow(message as Uint8Array))
					: Effect.flatMap(encode(message), (json) => Effect.sync(() => sendNow(json))),
			broadcast: (message) =>
				Effect.flatMap(encode(message), (json) =>
					Bus.publish(topic, `${FROM}${token}${FROM}${json}`),
				),
			close: (code = NORMAL, reason = "") => Effect.sync(() => refuse(code, reason)),
		};
		const hooked: AnySocketContext = { user, params, socket: connection };
		/** A hook run with the request's services: a failure is logged, and the socket stays open. */
		const hook = (name: string, effect: Effect.Effect<unknown, unknown, any>) =>
			effect.pipe(
				Effect.catchCause((cause) =>
					Effect.logError(`Channel ${info.path} ${name} failed`, Cause.pretty(cause)),
				),
			);
		const refuse = (code: number, reason: string) => {
			if (!closed) socket?.close(code, reason);
			close();
		};
		const close = () => {
			if (closed) return;
			closed = true;
			sessions.delete(token);
			const left = socket && info.close ? hook("close", info.close(hooked)) : Effect.void;
			// Its messages stop first, so `close` runs after the last `receive`.
			run(Effect.andThen(Scope.close(scope, Effect.void as never), left));
		};
		const fork = (effect: Effect.Effect<unknown, unknown, any>) =>
			run(Effect.forkIn(effect, scope, { startImmediately: true }));
		const session: SocketSession = {
			open: (opened) => {
				socket = opened;
				fork(
					Stream.runForEach(messages, (payload) => Effect.sync(() => deliver(payload))).pipe(
						// Ended by a shutdown: the client connects again, to a server that stays up.
						Effect.andThen(Effect.sync(() => refuse(SERVICE_RESTART, "The server is restarting"))),
					),
				);
				// `open` first, then each message one at a time, in the order they came.
				fork(
					Effect.andThen(
						info.open ? hook("open", info.open(hooked)) : Effect.void,
						Effect.forever(
							Effect.flatMap(Queue.take(incoming), (frame) =>
								decode(frame).pipe(
									Effect.matchCauseEffect({
										onFailure: () =>
											Effect.sync(() => refuse(INVALID_PAYLOAD, "Not a message of this Channel")),
										onSuccess: (message) => hook("receive", receive(message, hooked)),
									}),
								),
							),
						),
					),
				);
			},
			message: (frame) => {
				if (closed) return;
				if ((typeof frame !== "string") !== binary)
					return refuse(
						UNSUPPORTED_DATA,
						binary ? "This Channel takes binary frames" : "This Channel takes text frames",
					);
				if (
					typeof frame === "string"
						? overBytes(frame, maxFrameBytes)
						: frame.byteLength > maxFrameBytes
				)
					return refuse(TOO_BIG, `Frames are at most ${maxFrameBytes} bytes`);
				if (!Queue.offerUnsafe(incoming, frame)) refuse(POLICY_VIOLATION, "Too many messages");
			},
			close,
		};
		sessions.set(token, session);
		// A server that doesn't upgrade (one without WebSockets) leaves it unclaimed.
		const timer = setTimeout(() => {
			if (sessions.get(token) === session) close();
		}, CLAIM_MILLIS);
		(timer as { unref?: () => void }).unref?.();
		return HttpServerResponse.empty({ status: 200, headers: { [SOCKET_HEADER]: token } });
	});
