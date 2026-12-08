import { describe, expect, it } from "vitest";

import { SpaceBus } from "../../src/cloudflare/bus.ts";

const closing = (refuse = false, attachment: unknown = null) => {
	const calls: unknown[][] = [];
	const sent: string[] = [];
	const socket = {
		close: (...args: unknown[]) => {
			calls.push(args);
			if (refuse) throw new Error("Invalid WebSocket close code");
		},
		send: (message: string) => sent.push(message),
		deserializeAttachment: () => attachment,
	} as unknown as WebSocket;
	return { socket, calls, sent };
};

const bus = new SpaceBus({} as DurableObjectState, undefined);

describe("SpaceBus", () => {
	it("echoes a subscriber's close code", () => {
		const { socket, calls } = closing();
		bus.webSocketClose(socket, 1000, "done");
		expect(calls).toEqual([[1000, "done"]]);
	});

	it("closes without a code when the subscriber sent no close frame", () => {
		for (const code of [1005, 1006, 1015]) {
			const { socket, calls } = closing();
			bus.webSocketClose(socket, code, "");
			expect(calls).toEqual([[]]);
		}
	});

	it("does not throw when the socket refuses the close", () => {
		const { socket } = closing(true);
		expect(() => bus.webSocketClose(socket, 4000, "")).not.toThrow();
	});

	it("tells the others a Presence member left when its socket closes", () => {
		const member = closing(false, { conn: "c1", member: '"ann"' });
		const other = closing();
		const topic = new SpaceBus(
			{ getWebSockets: () => [member.socket, other.socket] } as unknown as DurableObjectState,
			undefined,
		);
		topic.webSocketClose(member.socket, 1000, "");
		expect(other.sent.map((json) => JSON.parse(json))).toEqual([
			{ _tag: "Leave", conn: "c1", member: '"ann"' },
		]);
		expect(member.sent).toEqual([]);
	});
});
