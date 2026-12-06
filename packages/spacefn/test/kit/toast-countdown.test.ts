import { describe, expect, it } from "vitest";

import { countdown } from "../../src/kit/components/toast/toast.client.ts";

describe("countdown", () => {
	it("keeps what is left while it is held", () => {
		let now = 0;
		const timers: number[] = [];
		const clock = {
			now: () => now,
			set: (_run: () => void, ms: number) => timers.push(ms),
			clear: () => {},
		};
		const timer = countdown(5000, () => {}, clock);
		timer.run();
		timer.run();
		now = 2000;
		timer.hold();
		now = 60_000;
		timer.hold();
		timer.run();
		expect(timers).toEqual([5000, 3000]);
	});
});
