import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";

import { Api } from "../src/http/api.ts";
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

// The shared api.ts.
const ChatChannel = make("chat/:room", {
	messages: Said,
	access: ({ params }) => Effect.succeed(params.room !== "secret"),
	transport: "websocket",
	incoming: Say,
	// Annotated, as it broadcasts on the Channel it declares.
	receive: (message, { params }): Effect.Effect<void, unknown, Bus> =>
		message.text === "boom"
			? Effect.fail("boom")
			: ChatChannel.broadcast(params, { _tag: "Said", text: message.text }),
});

// Its receive never finishes, so what the client sends piles up.
const StuckChannel = make("stuck", {
	messages: Said,
	access: "anyone",
	transport: "websocket",
	incoming: Say,
	receive: () => Effect.never,
});

const BigChannel = make("big", {
	messages: Said,
	access: "anyone",
	transport: "websocket",
	incoming: Say,
	maxFrameBytes: 200 * 1024,
	receive: () => Effect.void,
});

const api = [
	{
		file: "app/api.server.ts",
		shared: { ChatChannel, StuckChannel, BigChannel },
		server: { default: Api.handle({} as never) },
	},
];

const UPGRADE = { headers: { upgrade: "websocket", connection: "Upgrade" } };

const socket = () => {
	const sent: unknown[] = [];
	const closed: unknown[][] = [];
	const waiters: Array<() => void> = [];
	const fake: ChannelSocket = {
		send: (text) => {
			sent.push(JSON.parse(text));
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
	it("needs incoming and receive", () => {
		expect(() =>
			make("x", { messages: Said, access: "anyone", transport: "websocket" } as never),
		).toThrow(/incoming and receive/);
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
		const receive = () => Effect.void;
		for (const maxFrameBytes of [0, 1.5, 1024 * 1024 + 1])
			expect(() => make("x", { ...options, receive, maxFrameBytes })).toThrow(/maxFrameBytes/);
		expect(() => make("x", { ...options, receive, maxFrameBytes: 1024 * 1024 })).not.toThrow();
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
