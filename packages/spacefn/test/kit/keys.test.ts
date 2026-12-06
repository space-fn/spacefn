import { describe, expect, it } from "vitest";

import { turnedKey } from "../../src/kit/core/keys.client.ts";

describe("turnedKey", () => {
	it("swaps the side arrows right to left, and nothing else", () => {
		expect(turnedKey("ArrowRight", "rtl")).toBe("ArrowLeft");
		expect(turnedKey("ArrowLeft", "rtl")).toBe("ArrowRight");
		expect(["ArrowUp", "Home", "a"].map((key) => turnedKey(key, "rtl"))).toEqual([
			"ArrowUp",
			"Home",
			"a",
		]);
		expect(turnedKey("ArrowRight", "ltr")).toBe("ArrowRight");
	});
});
