import { Duration, Schema } from "effect";
import { describe, expect, it } from "vitest";

import { toSeconds, type DurationInput } from "../src/duration.ts";
import { Cache } from "../src/services/cache.ts";
import { Lock } from "../src/services/lock.ts";

describe("DurationInput", () => {
	it("takes a readable string or an Effect Duration", () => {
		const inputs: DurationInput[] = ["30 days", "1 second", Duration.minutes(5)];
		expect(inputs.map(toSeconds)).toEqual([2_592_000, 1, 300]);
	});

	it("refuses a bare number or Infinity in every option", () => {
		// @ts-expect-error: a bare number hides its unit
		const bare: DurationInput = 2_592_000;
		// @ts-expect-error: to last forever, leave the option out
		const forever: DurationInput = "Infinity";
		// @ts-expect-error: as an option, too
		Lock.make("bare", { ttl: 30 });
		// @ts-expect-error: as an option, too
		Cache.make("forever", { key: Schema.String, value: Schema.String, ttl: "Infinity" });
		expect([bare, forever]).toHaveLength(2);
	});
});
