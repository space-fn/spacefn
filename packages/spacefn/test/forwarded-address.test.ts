import { describe, expect, it } from "vitest";

import { forwardedAddress } from "../src/http/app.ts";

describe("forwardedAddress", () => {
	it("ignores the header without trusted proxies", () => {
		expect(forwardedAddress("203.0.113.9", 0)).toBeUndefined();
	});

	it("takes the address the nearest trusted proxy appended", () => {
		expect(forwardedAddress("203.0.113.9", 1)).toBe("203.0.113.9");
		expect(forwardedAddress("203.0.113.9, 10.0.0.2", 2)).toBe("203.0.113.9");
	});

	it("skips what the client put in front itself", () => {
		expect(forwardedAddress("1.1.1.1, 203.0.113.9", 1)).toBe("203.0.113.9");
	});

	it("gives nothing when the header is missing or shorter than the proxies", () => {
		expect(forwardedAddress(null, 1)).toBeUndefined();
		expect(forwardedAddress("203.0.113.9", 2)).toBeUndefined();
	});
});
