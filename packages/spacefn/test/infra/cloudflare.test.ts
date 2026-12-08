import { Effect, Exit, Redacted } from "effect";
import { describe, expect, it } from "vitest";

import {
	BOT_PROBES,
	Cloudflare,
	COMPATIBILITY_DATE,
	oneAppPerDomain,
	oneWafPerZone,
	postgresOrigin,
	shadowedBindings,
	wafRules,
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
		expect(Cloudflare.make({ domain: "shop.example.com" }).name).toBe(Cloudflare.name);
	});
});

describe("the Cloudflare Platform's WAF", () => {
	const rules = (options: Parameters<typeof wafRules>[0], dev = false) =>
		Effect.runSync(wafRules(options, dev));

	it("blocks the bot probes on the App's domain only", () => {
		const [rule, ...rest] = rules({ domain: "shop.example.com", waf: true });
		expect(rest).toEqual([]);
		expect(rule!.action).toBe("block");
		expect(rule!.expression).toMatch(/^http\.host eq "shop\.example\.com" and \(/);
		for (const path of BOT_PROBES)
			expect(rule!.expression).toContain(`(http.request.uri wildcard r"${path}")`);
		expect(rule!.expression).not.toContain('r"*config*"');
	});

	it("adds paths and rules, and can leave out the probes", () => {
		expect(
			rules({
				domain: "shop.example.com",
				waf: { probes: false, paths: ["/admin*", "*.asp"], rules: ['ip.src.country eq "XX"'] },
			}),
		).toEqual([
			{
				description: "Block bot probes",
				expression:
					'http.host eq "shop.example.com" and ((http.request.uri wildcard r"/admin*") or (http.request.uri wildcard r"*.asp"))',
				action: "block",
			},
			{
				description: "Block rule 1",
				expression: 'http.host eq "shop.example.com" and (ip.src.country eq "XX")',
				action: "block",
			},
		]);
		expect(rules({ domain: "shop.example.com", waf: { probes: false } })).toEqual([]);
	});

	it("is off unless set, and in `space dev`", () => {
		expect(rules({ domain: "shop.example.com" })).toEqual([]);
		expect(rules({ domain: "shop.example.com", waf: false })).toEqual([]);
		expect(rules({ domain: "shop.example.com", waf: true }, true)).toEqual([]);
		expect(rules({ waf: true }, true)).toEqual([]);
	});

	it("needs a domain", () => {
		const error = Effect.runSync(Effect.flip(wafRules({ waf: true }, false)));
		expect(error.code).toBe("DEPLOY_WAF_DOMAIN");
	});

	it("stops a deploy of two WAFs on one zone", () => {
		expect(Effect.runSync(Effect.exit(oneWafPerZone("example.com", "web", "web")))).toEqual(
			Exit.void,
		);
		const error = Effect.runSync(Effect.flip(oneWafPerZone("example.com", "web", "admin")));
		expect(error.code).toBe("DEPLOY_WAF_SHARED");
		expect(error.message).toBe(
			"Apps web and admin would both own the WAF rules of zone example.com",
		);
	});
});

describe("a Postgres database's Hyperdrive origin", () => {
	it("splits the URL, keeping the password redacted", () => {
		const origin = postgresOrigin(
			"postgres://app%40x:p%2Fss@db.example.com:6543/shop?sslmode=require",
		);
		expect({ ...origin, password: Redacted.value(origin.password) }).toEqual({
			scheme: "postgres",
			host: "db.example.com",
			port: 6543,
			database: "shop",
			user: "app@x",
			password: "p/ss",
			sslmode: "require",
		});
	});

	it("leaves the port and sslmode to Hyperdrive when the URL has none", () => {
		const origin = postgresOrigin("postgresql://u:p@localhost/app");
		expect(origin).toMatchObject({ scheme: "postgresql", host: "localhost", database: "app" });
		expect(origin).not.toHaveProperty("port");
		expect(origin).not.toHaveProperty("sslmode");
	});
});
