import { describe, expect, it } from "@effect/vitest";

import { awsCron } from "../../src/infra/aws-cron.ts";

describe("awsCron", () => {
	it("leaves the day of the week out when it's any", () => {
		expect(awsCron("*/5 * * * *")).toBe("cron(*/5 * * * ? *)");
		expect(awsCron("0 3 1 * *")).toBe("cron(0 3 1 * ? *)");
	});

	it("counts weekdays from Sunday as 1 and leaves the day of the month out", () => {
		expect(awsCron("0 9 * * 1")).toBe("cron(0 9 ? * 2 *)");
		expect(awsCron("0 9 * * 0,6")).toBe("cron(0 9 ? * 1,7 *)");
		expect(awsCron("0 9 * * 1-5")).toBe("cron(0 9 ? * 2-6 *)");
		expect(awsCron("0 9 * * 7")).toBe("cron(0 9 ? * 1 *)");
		expect(awsCron("0 9 * * 1/2")).toBe("cron(0 9 ? * 2/2 *)");
	});

	it("lists the days of a range that ends on cron's second Sunday", () => {
		expect(awsCron("0 9 * * 5-7")).toBe("cron(0 9 ? * 1,6,7 *)");
		expect(awsCron("0 9 * * 6-7")).toBe("cron(0 9 ? * 1,7 *)");
		expect(awsCron("0 9 * * 1-7/2")).toBe("cron(0 9 ? * 1,2,4,6 *)");
		expect(awsCron("0 9 * * 1,5-7")).toBe("cron(0 9 ? * 2,1,6,7 *)");
		expect(awsCron("0 9 * * 0-6")).toBe("cron(0 9 ? * 1-7 *)");
	});

	it("refuses a cron EventBridge can't run", () => {
		expect(() => awsCron("0 9 1 * 1")).toThrow(/both days/);
		expect(() => awsCron("0 9 * *")).toThrow(/5 fields/);
	});
});
