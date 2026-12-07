import { describe, expect, it } from "vitest";

import { SpaceBus } from "../../src/cloudflare/bus.ts";

const closing = (refuse = false) => {
	const calls: unknown[][] = [];
	const socket = {
		close: (...args: unknown[]) => {
			calls.push(args);
			if (refuse) throw new Error("Invalid WebSocket close code");
		},
	} as unknown as WebSocket;
	return { socket, calls };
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
});
