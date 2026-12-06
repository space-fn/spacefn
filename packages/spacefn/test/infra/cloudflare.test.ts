import { describe, expect, it } from "vitest";

import { Cloudflare, COMPATIBILITY_DATE, workerSettings } from "../../src/infra/cloudflare.ts";

describe("the Cloudflare Platform's Worker settings", () => {
	it("pins the compatibility date and leaves domains and workers.dev alone", () => {
		expect(workerSettings({}, false)).toEqual({ compatibility: { date: COMPATIBILITY_DATE } });
	});

	it("takes a domain, workers.dev off and another compatibility date", () => {
		expect(
			workerSettings(
				{ domain: "shop.example.com", workersDev: false, compatibilityDate: "2027-01-05" },
				false,
			),
		).toEqual({
			compatibility: { date: "2027-01-05" },
			domain: "shop.example.com",
			workersDev: false,
		});
	});

	it("keeps the domain out of `space dev`, which runs on localhost", () => {
		expect(workerSettings({ domain: "shop.example.com", workersDev: false }, true)).toEqual({
			compatibility: { date: COMPATIBILITY_DATE },
		});
	});

	it("is the same Platform with options", () => {
		expect(Cloudflare.with({ domain: "shop.example.com" }).name).toBe(Cloudflare.name);
	});
});
