import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";

import { Api, type HandlerOf } from "../src/http/api.ts";
import { make } from "../src/realtime/channel.ts";
import {
	claimSocket,
	MAX_PENDING_FRAMES,
	SOCKET_HEADER,
	type ChannelSocket,
} from "../src/realtime/websocket.ts";
import { Bus } from "../src/services/bus.ts";
import { serve } from "./serve.ts";

const Said = Schema.TaggedStruct("Said", { text: Schema.String });
const Say = Schema.TaggedStruct("Say", { text: Schema.String });

// The shared api.ts: each Channel's shape.
const ChatChannel = make("chat/:room", {
	messages: Said,
	access: ({ params }) => Effect.succeed(params.room !== "secret"),
	transport: "websocket",
	incoming: Say,
});

// Its receive never finishes, so what the client sends piles up.
const StuckChannel = make("stuck", {
	messages: Said,
	access: "anyone",
	transport: "websocket",
	incoming: Say,
});

const BigChannel = make("big", {
	messages: Said,
	access: "anyone",
	transport: "websocket",
	incoming: Say,
	maxFrameBytes: 200 * 1024,
});

// A room relaying bytes, as a Yjs server does: a welcome, a reply, the others, a goodbye.
const RoomChannel = make("rooms/:id", {
	access: "anyone",
	transport: "websocket",
	frames: "binary",
	state: () => ({ frames: 0 }),
});

// The api.server.ts: what runs on their sockets.
const chat: HandlerOf<typeof ChatChannel> = {
	receive: (message, { params }) =>
		message.text === "boom"
			? Effect.fail("boom")
			: ChatChannel.broadcast(params, { _tag: "Said", text: message.text }),
};

const left: string[] = [];
const room: HandlerOf<typeof RoomChannel> = {
	open: ({ socket }) => socket.send(new Uint8Array([0])),
	receive: (bytes, { socket, params }) =>
		Effect.gen(function* () {
			socket.state.frames++;
			if (bytes[0] === 1) return yield* socket.send(new Uint8Array([2, socket.state.frames]));
			if (bytes[0] === 3) return yield* RoomChannel.broadcast(params, bytes);
			if (bytes[0] === 9) return yield* socket.close(4000, "bye");
			yield* socket.broadcast(bytes);
		}),
	close: ({ socket, params }) =>
		Effect.sync(() => left.push(`${params.id}:${socket.state.frames}`)),
};

const api = [
	{
		file: "app/api.server.ts",
		shared: { ChatChannel, StuckChannel, BigChannel, RoomChannel },
		server: {
			default: Api.handle({
				"chat/:room": chat,
				stuck: { receive: () => Effect.never },
				big: { receive: () => Effect.void },
				"rooms/:id": room,
			} as never),
		},
	},
];

const UPGRADE = { headers: { upgrade: "websocket", connection: "Upgrade" } };

const socket = (binary = false) => {
	const sent: unknown[] = [];
	const closed: unknown[][] = [];
	const waiters: Array<() => void> = [];
	const fake: ChannelSocket = {
		send: (frame) => {
			sent.push(binary ? [...(frame as Uint8Array)] : JSON.parse(frame as string));
			waiters.splice(0).forEach((wake) => wake());
		},
		close: (...args) => {
			closed.push(args);
			waiters.splice(0).forEach((wake) => wake());
		},
	};
	const until = async (done: () => boolean) => {
		while (!done()) await new Promise<void>((wake) => waiters.push(wake));
	};
	return { fake, sent, closed, until };
};

describe("a websocket Channel", () => {
	it("needs incoming", () => {
		expect(() =>
			make("x", { messages: Said, access: "anyone", transport: "websocket" } as never),
		).toThrow(/needs incoming/);
	});

	it("takes its handlers in api.server.ts, not in api.ts", () => {
		expect(() =>
			make("x", {
				messages: Said,
				access: "anyone",
				transport: "websocket",
				incoming: Say,
				receive: () => Effect.void,
			} as never),
		).toThrow(/Api.handle in the api.server.ts/);
	});

	it("fails to start without its handlers, or with handlers but no receive", async () => {
		for (const handlers of [{}, { "chat/:room": { open: () => Effect.void } }]) {
			await using app = serve(
				{
					api: [
						{
							file: "app/api.server.ts",
							shared: { ChatChannel },
							server: { default: Api.handle(handlers as never) },
						},
					],
				},
				Bus.memory,
			);
			await expect(app.fetch("/")).rejects.toThrow(
				/No api.server.ts handles chat\/:room|has no receive/,
			);
		}
	});

	it("sends what's broadcast down the socket, and receives what the client sends", async () => {
		await using app = serve({ api }, Bus.memory);
		const response = await app.fetch(ChatChannel.url({ room: "1" }), UPGRADE);
		expect(response.status).toBe(200);
		const session = claimSocket(response)!;
		expect(session).toBeDefined();
		// Taken once.
		expect(claimSocket(response)).toBeUndefined();
		const { fake, sent, until } = socket();
		session.open(fake);
		session.message(JSON.stringify({ _tag: "Say", text: "hi" }));
		session.message(JSON.stringify({ _tag: "Say", text: "boom" }));
		session.message(JSON.stringify({ _tag: "Say", text: "again" }));
		await until(() => sent.length === 2);
		expect(sent).toEqual([
			{ _tag: "Said", text: "hi" },
			{ _tag: "Said", text: "again" },
		]);
		session.close();
	});

	it("closes the socket on a message that isn't one of its own", async () => {
		await using app = serve({ api }, Bus.memory);
		const session = claimSocket(await app.fetch(ChatChannel.url({ room: "1" }), UPGRADE))!;
		const { fake, closed, until } = socket();
		session.open(fake);
		session.message('{"_tag":"Shout"}');
		await until(() => closed.length === 1);
		expect(closed[0]![0]).toBe(1007);
		session.close();
	});

	it("refuses a cross-site handshake with 403, and lets its own site's in", async () => {
		await using app = serve({ api }, Bus.memory);
		const url = ChatChannel.url({ room: "1" });
		const from = (headers: Record<string, string>) =>
			app.fetch(url, { headers: { ...UPGRADE.headers, ...headers } });
		const evil = await from({ origin: "https://evil.example" });
		expect(evil.status).toBe(403);
		expect(evil.headers.get(SOCKET_HEADER)).toBeNull();
		expect((await from({ "sec-fetch-site": "cross-site" })).status).toBe(403);
		expect((await from({ "sec-fetch-site": "same-site" })).status).toBe(403);
		const own = await from({ origin: "http://app.test", "sec-fetch-site": "same-origin" });
		expect(own.status).toBe(200);
		claimSocket(own)!.close();
	});

	it("closes with 1009 on a frame over its limit, 64 KiB unless the Channel sets one", async () => {
		await using app = serve({ api }, Bus.memory);
		const frame = (bytes: number) =>
			JSON.stringify({ _tag: "Say", text: "x".repeat(bytes - '{"_tag":"Say","text":""}'.length) });
		const chat = claimSocket(await app.fetch(ChatChannel.url({ room: "1" }), UPGRADE))!;
		const small = socket();
		chat.open(small.fake);
		chat.message(frame(64 * 1024));
		chat.message(frame(64 * 1024 + 1));
		expect(small.closed).toEqual([[1009, "Frames are at most 65536 bytes"]]);
		// Counted in UTF-8 bytes, not characters.
		const wide = claimSocket(await app.fetch(ChatChannel.url({ room: "1" }), UPGRADE))!;
		const emoji = socket();
		wide.open(emoji.fake);
		wide.message(JSON.stringify({ _tag: "Say", text: "😀".repeat(20_000) }));
		expect(emoji.closed[0]![0]).toBe(1009);
		const big = claimSocket(await app.fetch(BigChannel.url({}), UPGRADE))!;
		const large = socket();
		big.open(large.fake);
		big.message(frame(100 * 1024));
		expect(large.closed).toEqual([]);
		big.close();
	});

	it("takes a maxFrameBytes from 1 byte to 1 MiB", () => {
		const options = {
			messages: Said,
			access: "anyone",
			transport: "websocket",
			incoming: Say,
		} as const;
		for (const maxFrameBytes of [0, 1.5, 1024 * 1024 + 1])
			expect(() => make("x", { ...options, maxFrameBytes })).toThrow(/maxFrameBytes/);
		expect(() => make("x", { ...options, maxFrameBytes: 1024 * 1024 })).not.toThrow();
	});

	it("closes with 1008 when the client sends faster than receive keeps up", async () => {
		await using app = serve({ api }, Bus.memory);
		const session = claimSocket(await app.fetch(StuckChannel.url({}), UPGRADE))!;
		const { fake, closed } = socket();
		session.open(fake);
		const say = JSON.stringify({ _tag: "Say", text: "hi" });
		// The first is in receive for good; the rest wait.
		session.message(say);
		await new Promise((wake) => setTimeout(wake, 10));
		for (let i = 0; i < MAX_PENDING_FRAMES; i++) session.message(say);
		expect(closed).toEqual([]);
		session.message(say);
		expect(closed).toEqual([[1008, "Too many messages"]]);
	});

	it("answers 426 without an upgrade, and access's refusal before one", async () => {
		await using app = serve({ api }, Bus.memory);
		const plain = await app.fetch(ChatChannel.url({ room: "1" }));
		expect(plain.status).toBe(426);
		const refused = await app.fetch(ChatChannel.url({ room: "secret" }), UPGRADE);
		expect(refused.status).toBe(403);
		expect(refused.headers.get(SOCKET_HEADER)).toBeNull();
	});
});

describe("a binary websocket Channel", () => {
	const join = async (app: { fetch: (url: string, init?: RequestInit) => Promise<Response> }) => {
		const session = claimSocket(await app.fetch(RoomChannel.url({ id: "1" }), UPGRADE))!;
		const client = socket(true);
		session.open(client.fake);
		return { session, ...client };
	};

	it("welcomes a client in open, replies to it alone, and relays to the others", async () => {
		await using app = serve({ api }, Bus.memory);
		const ann = await join(app);
		const bob = await join(app);
		await ann.until(() => ann.sent.length === 1);
		await bob.until(() => bob.sent.length === 1);
		ann.session.message(new Uint8Array([1]));
		await ann.until(() => ann.sent.length === 2);
		expect(ann.sent).toEqual([[0], [2, 1]]);
		ann.session.message(new Uint8Array([7, 7]));
		await bob.until(() => bob.sent.length === 2);
		expect(bob.sent).toEqual([[0], [7, 7]]);
		// Not back to the one that sent it, and each connection keeps its own state.
		await new Promise((wake) => setTimeout(wake, 10));
		expect(ann.sent).toEqual([[0], [2, 1]]);
		bob.session.message(new Uint8Array([1]));
		await bob.until(() => bob.sent.length === 3);
		expect(bob.sent[2]).toEqual([2, 1]);
		ann.session.close();
		bob.session.close();
	});

	it("runs close once the socket closed, and closes it when asked", async () => {
		await using app = serve({ api }, Bus.memory);
		left.length = 0;
		const ann = await join(app);
		ann.session.message(new Uint8Array([9]));
		await ann.until(() => ann.closed.length === 1);
		expect(ann.closed).toEqual([[4000, "bye"]]);
		for (let i = 0; i < 50 && left.length === 0; i++)
			await new Promise((wake) => setTimeout(wake, 2));
		expect(left).toEqual(["1:1"]);
	});

	it("closes with 1003 on a text frame, and a text Channel on a binary one", async () => {
		await using app = serve({ api }, Bus.memory);
		const ann = await join(app);
		ann.session.message("hi");
		expect(ann.closed).toEqual([[1003, "This Channel takes binary frames"]]);
		const chat = claimSocket(await app.fetch(ChatChannel.url({ room: "1" }), UPGRADE))!;
		const bob = socket();
		chat.open(bob.fake);
		chat.message(new Uint8Array([1]));
		expect(bob.closed).toEqual([[1003, "This Channel takes text frames"]]);
	});

	it("takes bytes in the Channel's broadcast, which reaches everyone", async () => {
		await using app = serve({ api }, Bus.memory);
		const ann = await join(app);
		const bob = await join(app);
		ann.session.message(new Uint8Array([3, 4]));
		await ann.until(() => ann.sent.length === 2);
		await bob.until(() => bob.sent.length === 2);
		expect([ann.sent[1], bob.sent[1]]).toEqual([
			[3, 4],
			[3, 4],
		]);
		ann.session.close();
		bob.session.close();
	});
});
