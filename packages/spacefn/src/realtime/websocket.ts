/**
 * `"websocket"` Channels: an upgrade of the GET at `/_space/channels/<path>?<params>`.
 * Each broadcast goes down as its JSON in a text frame, and each text frame
 * the client sends is decoded with `incoming` and given to `receive`.
 *
 * The App admits the subscriber and opens a {@link SocketSession} as it would
 * answer the GET; the server it runs on (Bun, Bun or the Worker) then
 * upgrades the connection on the same port and plugs the socket in.
 */
import { Cause, Effect, Queue, Schema, Scope, Stream } from "effect";
import { HttpServerResponse } from "effect/http";

import type { User } from "../ui/access.ts";
import { DEFAULT_MAX_FRAME_BYTES, messageCodec, type ChannelInfo } from "./channel.ts";
import { channelMessages } from "./subscribe.ts";

/** The header of the App's answer that names the session to upgrade to. Never sent to the client. */
export const SOCKET_HEADER = "x-space-socket";

/** How long a session waits for its server to upgrade the connection. */
const CLAIM_MILLIS = 30_000;

/** How many frames a session holds while `receive` works through them. One more closes the socket. */
export const MAX_PENDING_FRAMES = 64;

/** Close codes a session sends (RFC 6455, 7.4.1). */
const INVALID_PAYLOAD = 1007;
const POLICY_VIOLATION = 1008;
const TOO_BIG = 1009;

const encoder = new TextEncoder();
/** The UTF-8 length of `text` is over `max`; it is at most three bytes a UTF-16 unit. */
const overBytes = (text: string, max: number) =>
	text.length * 3 > max && encoder.encode(text).length > max;

/** A server's WebSocket, as a session uses it. */
export interface ChannelSocket {
	readonly send: (text: string) => void;
	readonly close: (code?: number, reason?: string) => void;
}

/** A subscriber the App let in, waiting for its socket. */
export interface SocketSession {
	/** The upgrade is done: broadcasts start going down `socket`. */
	readonly open: (socket: ChannelSocket) => void;
	/** A text frame from the client. */
	readonly message: (text: string) => void;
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
		const incoming = yield* Queue.dropping<string>(MAX_PENDING_FRAMES);
		const maxFrameBytes = info.maxFrameBytes ?? DEFAULT_MAX_FRAME_BYTES;
		let socket: ChannelSocket | undefined;
		const decode: (text: string) => Effect.Effect<unknown, unknown> = info.incoming
			? Schema.decodeEffect(messageCodec(info.incoming))
			: () => Effect.fail("This Channel takes no messages");
		const receive = info.receive ?? (() => Effect.void);
		let closed = false;
		const refuse = (code: number, reason: string) => {
			socket?.close(code, reason);
			close();
		};
		const close = () => {
			if (closed) return;
			closed = true;
			sessions.delete(token);
			run(Scope.close(scope, Effect.void as never));
		};
		const fork = (effect: Effect.Effect<unknown, unknown, any>) =>
			run(Effect.forkIn(effect, scope, { startImmediately: true }));
		const session: SocketSession = {
			open: (opened) => {
				socket = opened;
				fork(
					Stream.runForEach(messages, (json) => Effect.sync(() => opened.send(json))).pipe(
						// Ended by a shutdown: the client connects again, to a server that stays up.
						Effect.andThen(Effect.sync(() => refuse(SERVICE_RESTART, "The server is restarting"))),
					),
				);
				// One at a time, in the order they came.
				fork(
					Effect.forever(
						Effect.flatMap(Queue.take(incoming), (text) =>
							decode(text).pipe(
								Effect.matchCauseEffect({
									onFailure: () =>
										Effect.sync(() =>
											opened.close(INVALID_PAYLOAD, "Not a message of this Channel"),
										),
									onSuccess: (message) =>
										receive(message, { user, params }).pipe(
											Effect.catchCause((cause) =>
												Effect.logError(`Channel ${info.path} receive failed`, Cause.pretty(cause)),
											),
										),
								}),
							),
						),
					),
				);
			},
			message: (text) => {
				if (closed) return;
				if (overBytes(text, maxFrameBytes))
					return refuse(TOO_BIG, `Frames are at most ${maxFrameBytes} bytes`);
				if (!Queue.offerUnsafe(incoming, text)) refuse(POLICY_VIOLATION, "Too many messages");
			},
			close,
		};
		const token = crypto.randomUUID();
		sessions.set(token, session);
		// A server that doesn't upgrade (one without WebSockets) leaves it unclaimed.
		const timer = setTimeout(() => {
			if (sessions.get(token) === session) close();
		}, CLAIM_MILLIS);
		(timer as { unref?: () => void }).unref?.();
		return HttpServerResponse.empty({ status: 200, headers: { [SOCKET_HEADER]: token } });
	});
