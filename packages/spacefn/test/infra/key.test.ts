import { describe, expect, it } from "vitest";

import { withKey } from "../../src/infra/commands/key.ts";

describe("space key:generate", () => {
	it("adds APP_KEY to .env, keeping the rest", () => {
		expect(withKey("", "k1", false)).toBe("APP_KEY=k1\n");
		expect(withKey("PORT=3000", "k1", false)).toBe("PORT=3000\nAPP_KEY=k1\n");
	});

	it("keeps a key there already unless rotating, which keeps the old one to decrypt with", () => {
		expect(withKey("APP_KEY=k1\n", "k2", false)).toBeUndefined();
		expect(withKey("APP_KEY=k1\nPORT=1\n", "k2", true)).toBe(
			"APP_KEY=k2\nPORT=1\nAPP_PREVIOUS_KEYS=k1\n",
		);
		expect(withKey("APP_KEY=k2\nAPP_PREVIOUS_KEYS=k1\n", "k3", true)).toBe(
			"APP_KEY=k3\nAPP_PREVIOUS_KEYS=k2,k1\n",
		);
	});
});
