/** WebSocket Channels on a `node:http` server, Node's own or Vite's in `space dev`. */
import { STATUS_CODES, type IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

import type { WebSocket, WebSocketServer } from "@effect/platform-node/NodeWS";
import {
	claimSocket,
	MAX_FRAME_BYTES,
	type ChannelSocket,
	type SocketSession,
} from "spacefn/internal/runtime";

/** An answer that isn't an upgrade, written to the bare socket of an upgrade request. */
const refuseUpgrade = async (response: Response, socket: Duplex) => {
	const body = response.body ? Buffer.from(await response.arrayBuffer()) : Buffer.alloc(0);
	const head = [
		`HTTP/1.1 ${response.status} ${response.statusText || STATUS_CODES[response.status] || ""}`,
	];
	for (const [name, value] of response.headers)
		if (name !== "content-length" && name !== "connection") head.push(`${name}: ${value}`);
	head.push(`content-length: ${body.length}`, "connection: close", "", "");
	socket.end(Buffer.concat([Buffer.from(head.join("\r\n")), body]));
};

/** A Channel's WebSocket on `ws`: what the client sends goes to `session` until it closes. */
const plugIn = (session: SocketSession) => (ws: WebSocket) => {
	const socket: ChannelSocket = {
		send: (frame) => ws.send(frame),
		close: (code, reason) => ws.close(code, reason),
	};
	ws.on("message", (data, binary) => {
		// Each frame comes as one Buffer (ws's default binaryType).
		const buffer = data as Buffer;
		session.message(
			binary
				? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
				: buffer.toString("utf8"),
		);
	});
	ws.once("close", () => session.close());
	ws.once("error", () => session.close());
	session.open(socket);
};

/**
 * Upgrades the requests the app opens a Channel's session for, on `ws`; the
 * app's other answers are written to the bare socket and it is closed.
 */
export const channelUpgrades = () => {
	// Loaded on the first upgrade: Vite's module runner can't run `ws`, a CommonJS package.
	let sockets: WebSocketServer | undefined;
	const server = async () =>
		(sockets ??= new (await import("@effect/platform-node/NodeWS")).WebSocketServer({
			noServer: true,
			// The most any Channel takes; the session holds each to its own limit.
			maxPayload: MAX_FRAME_BYTES,
		}));
	return {
		upgrade: async (
			incoming: IncomingMessage,
			socket: Duplex,
			head: Buffer,
			request: Request | undefined,
			fetch: (request: Request) => Promise<Response>,
		) => {
			socket.on("error", () => socket.destroy());
			if (!request) return void socket.end("HTTP/1.1 400 Bad Request\r\nconnection: close\r\n\r\n");
			try {
				const response = await fetch(request);
				const session = claimSocket(response);
				if (!session) return await refuseUpgrade(response, socket);
				const upgrades = await server();
				if (socket.destroyed) return session.close();
				upgrades.handleUpgrade(incoming, socket, head, plugIn(session));
			} catch {
				socket.destroy();
			}
		},
		/** Closes every Channel's socket now. */
		terminate: () => {
			for (const ws of sockets?.clients ?? []) ws.terminate();
		},
	};
};
