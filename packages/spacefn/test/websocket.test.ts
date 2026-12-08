import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";

import { Api } from "../src/http/api.ts";
import { make } from "../src/realtime/channel.ts";
import { claimSocket, SOCKET_HEADER, type ChannelSocket } from "../src/realtime/websocket.ts";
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

const api = [
	{
		file: "app/api.server.ts",
		shared: { ChatChannel },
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

	it("answers 426 without an upgrade, and access's refusal before one", async () => {
		await using app = serve({ api }, Bus.memory);
		const plain = await app.fetch(ChatChannel.url({ room: "1" }));
		expect(plain.status).toBe(426);
		const refused = await app.fetch(ChatChannel.url({ room: "secret" }), UPGRADE);
		expect(refused.status).toBe(403);
		expect(refused.headers.get(SOCKET_HEADER)).toBeNull();
	});
});
