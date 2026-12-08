import { createServer, STATUS_CODES, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";

import { WebSocketServer, type WebSocket } from "@effect/platform-node/NodeWS";
import {
	claimSocket,
	SECURITY_HEADERS,
	type ChannelSocket,
	type SocketSession,
} from "spacefn/internal/runtime";

/** What `serve` needs of an HTTP server, on Bun or on Node. */
export interface WebServer {
	readonly url: string;
	/** Stops taking requests and waits for those in flight; `force` closes every connection now. */
	readonly stop: (force?: boolean) => Promise<void>;
}

export interface WebServerOptions {
	readonly port: number;
	readonly hostname: string;
	/** Seconds a connection may sit without a byte either way. */
	readonly idleTimeout: number;
	readonly fetch: (request: Request, clientIp?: string) => Promise<Response>;
}

/** The address a server listens on, as a URL to print. */
const urlOf = ({ address, port }: AddressInfo) =>
	`http://${address === "0.0.0.0" || address === "::" ? "localhost" : address.includes(":") ? `[${address}]` : address}:${port}/`;

/** `Host` as the request URL's authority: a name or address and a port, nothing else. */
const HOST = /^(?:[\w.-]+|\[[\da-f:.]+\])(?::\d{1,5})?$/i;

const badRequest = (response: ServerResponse) => {
	response.writeHead(400, { ...SECURITY_HEADERS, "content-type": "text/plain; charset=utf-8" });
	response.end("Bad Request");
};

/**
 * The request body as a web stream. Cancelling it, or a response that ends before
 * it is read (a 413 refused up front), drains the rest instead of destroying the
 * socket, which would reset the connection the client is about to reuse.
 */
const bodyOf = (
	incoming: IncomingMessage,
	outgoing: ServerResponse,
): ReadableStream<Uint8Array> => {
	let open = true;
	const drain = () => {
		open = false;
		incoming.removeAllListeners("data");
		incoming.resume();
	};
	outgoing.once("finish", () => {
		if (!incoming.complete) drain();
	});
	return new ReadableStream<Uint8Array>({
		start(controller) {
			incoming.on("data", (chunk: Buffer) => {
				controller.enqueue(new Uint8Array(chunk));
				if ((controller.desiredSize ?? 0) <= 0) incoming.pause();
			});
			incoming.once("end", () => open && controller.close());
			incoming.once("error", (error) => open && controller.error(error));
			incoming.pause();
		},
		pull: () => void incoming.resume(),
		cancel: drain,
	});
};

/** A Node request as a web Request, its body streamed, aborted when the client goes away. */
const toRequest = (
	incoming: IncomingMessage,
	outgoing: ServerResponse | undefined,
	signal: AbortSignal,
): Request | undefined => {
	const host = incoming.headers.host ?? "localhost";
	const target = incoming.url ?? "/";
	// Origin-form only, joined as text: neither `//evil.example/` nor an absolute URL picks the host.
	if (!HOST.test(host) || !target.startsWith("/")) return undefined;
	const url = URL.parse(`http://${host}${target}`);
	if (!url) return undefined;
	const headers = new Headers();
	const raw = incoming.rawHeaders;
	for (let i = 0; i < raw.length; i += 2) headers.append(raw[i]!, raw[i + 1]!);
	const method = incoming.method ?? "GET";
	const bodyless = method === "GET" || method === "HEAD";
	return new Request(url, {
		method,
		headers,
		signal,
		...(bodyless || !outgoing
			? {}
			: {
					body: bodyOf(incoming, outgoing),
					duplex: "half",
				}),
	});
};

/** Writes a web Response, streaming its body with backpressure; a client that leaves cancels it. */
const send = async (response: Response, outgoing: ServerResponse, method: string) => {
	const cookies = response.headers.getSetCookie();
	for (const [name, value] of response.headers)
		if (name !== "set-cookie") outgoing.setHeader(name, value);
	if (cookies.length > 0) outgoing.setHeader("set-cookie", cookies);
	outgoing.writeHead(response.status, response.statusText || undefined);
	if (!response.body || method === "HEAD") {
		await response.body?.cancel();
		outgoing.end();
		return;
	}
	const reader = response.body.getReader();
	const gone = () => void reader.cancel().catch(() => {});
	outgoing.once("close", gone);
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (outgoing.destroyed) return;
			if (!outgoing.write(value))
				await new Promise<void>((resolve) => {
					outgoing.once("drain", resolve);
					outgoing.once("close", resolve);
				});
		}
		outgoing.end();
	} finally {
		outgoing.off("close", gone);
	}
};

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
		send: (text) => ws.send(text),
		close: (code, reason) => ws.close(code, reason),
	};
	ws.on("message", (data, binary) => {
		// A text frame comes as one Buffer (ws's default binaryType).
		if (!binary) session.message((data as Buffer).toString("utf8"));
	});
	ws.once("close", () => session.close());
	ws.once("error", () => session.close());
	session.open(socket);
};

/**
 * Serves `fetch` through `node:http`, for Node (Bun runs `Bun.serve`). The
 * client's address is the socket's; `trustProxy` is applied by the app.
 * Node's own limits stay: 60s to send the headers, 300s for the whole request.
 */
export const nodeServer = (options: WebServerOptions): Promise<WebServer> => {
	const server = createServer(async (incoming, outgoing) => {
		const aborted = new AbortController();
		outgoing.once("close", () => {
			if (!outgoing.writableFinished) aborted.abort();
		});
		const request = toRequest(incoming, outgoing, aborted.signal);
		if (!request) return badRequest(outgoing);
		try {
			const response = await options.fetch(request, incoming.socket.remoteAddress);
			await send(response, outgoing, request.method);
		} catch {
			// The app answers its own errors; this is a broken connection.
			outgoing.destroy();
		}
	});
	// A WebSocket Channel: the app admits it and opens its session, then `ws` upgrades.
	const sockets = new WebSocketServer({ noServer: true });
	server.on("upgrade", async (incoming: IncomingMessage, socket: Duplex, head: Buffer) => {
		const aborted = new AbortController();
		socket.once("close", () => aborted.abort());
		socket.on("error", () => socket.destroy());
		const request = toRequest(incoming, undefined, aborted.signal);
		if (!request) return socket.end("HTTP/1.1 400 Bad Request\r\nconnection: close\r\n\r\n");
		try {
			const response = await options.fetch(request, incoming.socket.remoteAddress);
			const session = claimSocket(response);
			if (!session) return await refuseUpgrade(response, socket);
			if (socket.destroyed) return session.close();
			sockets.handleUpgrade(incoming, socket, head, plugIn(session));
		} catch {
			socket.destroy();
		}
	});
	// Live pages send a keepalive every 15s, so a quiet connection is a dead one.
	server.timeout = options.idleTimeout * 1000;
	return new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(options.port, options.hostname, () => {
			server.off("error", reject);
			resolve({
				url: urlOf(server.address() as AddressInfo),
				stop: (force) =>
					new Promise((done) => {
						if (force) {
							server.closeAllConnections();
							for (const ws of sockets.clients) ws.terminate();
						}
						if (!server.listening) return done();
						server.close(() => done());
						server.closeIdleConnections();
					}),
			});
		});
	});
};

/** Serves `fetch` through `Bun.serve`, which is faster on Bun than its `node:http`. */
export const bunServer = async (options: WebServerOptions): Promise<WebServer> => {
	const server = Bun.serve<SocketSession>({
		port: options.port,
		hostname: options.hostname,
		idleTimeout: options.idleTimeout,
		fetch: async (request, server) => {
			const response = await options.fetch(request, server.requestIP(request)?.address);
			const session = claimSocket(response);
			if (!session) return response;
			if (server.upgrade(request, { data: session })) return undefined;
			session.close();
			return new Response("Expected a WebSocket upgrade", { status: 400 });
		},
		// A WebSocket Channel's: what the client sends goes to its session until it closes.
		websocket: {
			open: (ws) =>
				ws.data.open({
					send: (text) => void ws.send(text),
					close: (code, reason) => ws.close(code, reason),
				}),
			message: (ws, message) => {
				if (typeof message === "string") ws.data.message(message);
			},
			close: (ws) => ws.data.close(),
			// Channels with a server's keepalive don't need Bun's idle close.
			idleTimeout: 0,
			sendPings: true,
		},
	});
	return { url: String(server.url), stop: (force) => server.stop(force) };
};
