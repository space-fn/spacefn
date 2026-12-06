import { Effect, Exit } from "effect";
import { describe, expect, it } from "vitest";

import {
	Cloudflare,
	COMPATIBILITY_DATE,
	oneAppPerDomain,
	shadowedBindings,
	workerSettings,
} from "../../src/infra/cloudflare.ts";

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

	it("stops a deploy whose variable is named as a binding", () => {
		const bindings = { KV: {}, SPACE_BUS: {}, DB_MAIN: {} };
		expect(
			Effect.runSync(Effect.exit(shadowedBindings("web", { GREETING: "hi" }, bindings))),
		).toEqual(Exit.void);
		const error = Effect.runSync(
			Effect.flip(shadowedBindings("web", { KV: "x", GREETING: "hi", DB_MAIN: "y" }, bindings)),
		);
		expect(error.code).toBe("DEPLOY_ENV_RESERVED");
		expect(error.message).toContain(
			"App web has variables named as its Worker's bindings: KV, DB_MAIN",
		);
	});

	it("stops a deploy of two Apps to one domain", () => {
		const claim = oneAppPerDomain("shop.example.com");
		expect(Effect.runSync(Effect.exit(claim("web")))).toEqual(Exit.void);
		expect(Effect.runSync(Effect.exit(claim("web")))).toEqual(Exit.void);
		const error = Effect.runSync(Effect.flip(claim("admin")));
		expect(error.code).toBe("DEPLOY_DOMAIN_SHARED");
		expect(error.message).toBe("Apps web and admin would both deploy to shop.example.com");
		const none = oneAppPerDomain(undefined);
		expect(Effect.runSync(Effect.exit(Effect.andThen(none("web"), none("admin"))))).toEqual(
			Exit.void,
		);
	});

	it("is the same Platform with options", () => {
		expect(Cloudflare.with({ domain: "shop.example.com" }).name).toBe(Cloudflare.name);
	});
});
