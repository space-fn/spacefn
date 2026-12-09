import { describe, expect, it } from "@effect/vitest";

import { observePort, workerDevPort } from "../../src/infra/dev.ts";

describe("space dev ports", () => {
	it("serves Cloudflare Apps from 5173 and Observe on 4318 by default", () => {
		expect(workerDevPort(undefined, 2, 0)).toBe(5173);
		expect(workerDevPort(undefined, 2, 1)).toBe(5174);
		expect(workerDevPort(undefined, 2)).toBe(4318);
	});

	it("serves Cloudflare Apps from --port and Observe after them", () => {
		expect(workerDevPort(3000, 2, 0)).toBe(3000);
		expect(workerDevPort(3000, 2, 1)).toBe(3001);
		expect(workerDevPort(3000, 2)).toBe(3002);
	});

	it("puts Observe where Bun's space dev does for one App", () => {
		expect(workerDevPort(undefined, 1)).toBe(observePort(undefined));
		expect(workerDevPort(3000, 1)).toBe(observePort(3000));
	});
});
