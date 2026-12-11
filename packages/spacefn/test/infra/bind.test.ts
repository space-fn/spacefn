import { Effect } from "effect";
import { describe, expect, it } from "vitest";

import { App, APP } from "../../src/apps.ts";
import { SpaceError } from "../../src/http/errors.ts";
import { reservedBindings } from "../../src/infra/cloudflare.ts";
import { bindVariables } from "../../src/infra/stack.ts";

describe("an App's bind", () => {
	it("keeps the raw resources by binding name", () => {
		const alerts = Effect.succeed("arn:aws:sqs:alerts");
		const app = App.make("bind-ok", { uses: [], bind: { ALERTS: alerts } });
		expect(app[APP].bind).toEqual({ ALERTS: alerts });
	});

	it("throws on a binding not named in capitals", () => {
		expect(() => App.make("bind-bad", { uses: [], bind: { alerts: Effect.void } })).toThrow(
			/binds alerts: name each binding in capitals/,
		);
	});

	it("stops a Cloudflare deploy binding a name spacefn uses", () => {
		const error = Effect.runSync(
			Effect.flip(reservedBindings("web", { KV: 1, ALERTS: 2 }, { KV: {}, SPACE_BUS: {} })),
		);
		expect(error.code).toBe("DEPLOY_BIND_RESERVED");
		expect(error.message).toContain(
			"App web binds resources under names spacefn's bindings use: KV",
		);
	});

	it("gives string values as env variables, and stops on anything else", () => {
		const variables = (app: Parameters<typeof bindVariables>[0]) =>
			bindVariables(app) as Effect.Effect<Record<string, unknown>, SpaceError>;
		const ok = { name: "web", bind: { QUEUE_URL: Effect.succeed("https://sqs/alerts") } };
		expect(Effect.runSync(variables(ok))).toEqual({ QUEUE_URL: "https://sqs/alerts" });
		const bad = { name: "web", bind: { QUEUE: Effect.succeed({ arn: "x" }) } };
		const error = Effect.runSync(Effect.flip(variables(bad)));
		expect(error.code).toBe("DEPLOY_BIND_VALUE");
	});
});
