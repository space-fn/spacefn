import { Effect, Schema } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { nodeServer, type WebServer } from "../../src/bun/http.ts";
import { Api, type HandlerOf } from "../../src/http/api.ts";
import { make } from "../../src/realtime/channel.ts";
import { Bus } from "../../src/services/bus.ts";
import { serve, type Served } from "../serve.ts";

const Said = Schema.TaggedStruct("Said", { text: Schema.String });
const Say = Schema.TaggedStruct("Say", { text: Schema.String });

const EchoChannel = make("echo/:room", {
	messages: Said,
	access: ({ params }) => Effect.succeed(params.room !== "secret"),
	transport: "websocket",
	incoming: Say,
});
const echo: HandlerOf<typeof EchoChannel> = {
	receive: (message, { params }) =>
		EchoChannel.broadcast(params, { _tag: "Said", text: message.text }),
};

// Bytes both ways: echoes to the sender, relays to the others.
const RelayChannel = make("relay/:room", {
	access: "anyone",
	transport: "websocket",
	frames: "binary",
});
const relay: HandlerOf<typeof RelayChannel> = {
	receive: (bytes, { socket }) =>
		Effect.andThen(socket.send(bytes.map((byte) => byte + 1)), socket.broadcast(bytes)),
};

let app: Served;
let server: WebServer;

beforeAll(async () => {
	app = serve(
		{
			api: [
				{
					file: "app/api.server.ts",
					shared: { EchoChannel, RelayChannel },
					server: { default: Api.handle({ "echo/:room": echo, "relay/:room": relay } as never) },
				},
			],
		},
		Bus.memory,
	);
	server = await nodeServer({
		port: 0,
		hostname: "127.0.0.1",
		idleTimeout: 30,
		fetch: (request) => app.fetch(request),
	});
});

afterAll(async () => {
	await server.stop(true);
	await app.dispose();
});

const open = (room: string) => {
	const ws = new WebSocket(new URL(EchoChannel.url({ room }), server.url));
	const messages: unknown[] = [];
	ws.addEventListener("message", (event) => messages.push(JSON.parse(String(event.data))));
	const opened = new Promise<void>((resolve, reject) => {
		ws.addEventListener("open", () => resolve());
		ws.addEventListener("error", () => reject(new Error("refused")));
	});
	return { ws, messages, opened };
};

const until = async (done: () => boolean) => {
	for (let i = 0; i < 200 && !done(); i++) await new Promise((wake) => setTimeout(wake, 10));
	expect(done()).toBe(true);
};

describe("a websocket Channel on Node", () => {
	it("upgrades on the same port, and broadcasts what one client sends to every subscriber", async () => {
		const ann = open("1");
		const bob = open("1");
		await Promise.all([ann.opened, bob.opened]);
		ann.ws.send(JSON.stringify({ _tag: "Say", text: "hi" }));
		await until(() => bob.messages.length === 1 && ann.messages.length === 1);
		expect(bob.messages).toEqual([{ _tag: "Said", text: "hi" }]);
		ann.ws.close();
		bob.ws.close();
	});

	it("closes with 1009 on a frame over the Channel's limit", async () => {
		const ann = open("1");
		await ann.opened;
		const closed = new Promise<number>((resolve) =>
			ann.ws.addEventListener("close", (event) => resolve(event.code)),
		);
		ann.ws.send(JSON.stringify({ _tag: "Say", text: "x".repeat(2 * 1024 * 1024) }));
		expect(await closed).toBe(1009);
	});

	it("refuses the upgrade when access does", async () => {
		const response = await fetch(new URL(EchoChannel.url({ room: "secret" }), server.url));
		expect(response.status).toBe(426);
		await expect(open("secret").opened).rejects.toThrow("refused");
	});

	it("carries a binary Channel's bytes in binary frames, both ways", async () => {
		const connect = () => {
			const ws = new WebSocket(new URL(RelayChannel.url({ room: "1" }), server.url));
			ws.binaryType = "arraybuffer";
			const frames: number[][] = [];
			ws.addEventListener("message", (event) =>
				frames.push([...new Uint8Array(event.data as ArrayBuffer)]),
			);
			return { ws, frames, opened: new Promise((resolve) => ws.addEventListener("open", resolve)) };
		};
		const ann = connect();
		const bob = connect();
		await Promise.all([ann.opened, bob.opened]);
		ann.ws.send(new Uint8Array([1, 2]));
		await until(() => ann.frames.length === 1 && bob.frames.length === 1);
		expect(ann.frames).toEqual([[2, 3]]);
		expect(bob.frames).toEqual([[1, 2]]);
		ann.ws.close();
		bob.ws.close();
	});
});
