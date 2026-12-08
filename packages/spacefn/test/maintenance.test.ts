import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Option, Redacted } from "effect";

import { html } from "../src/html.ts";
import { BYPASS_COOKIE, DOWN_KEY, setDown } from "../src/http/maintenance.ts";
import { Endpoint } from "../src/http/route.ts";
import type { ManifestErrorPage, ManifestRoute } from "../src/manifest.ts";
import { Crypt } from "../src/services/crypt.ts";
import { Kv, type KvShape } from "../src/services/kv.ts";
import { serve } from "./serve.ts";

const browser = { accept: "text/html,application/xhtml+xml,*/*;q=0.8" };

const routes: ManifestRoute[] = [
	{
		path: "/hello",
		params: [],
		file: "app/routes/hello.ts",
		module: { default: Endpoint.get({ access: "anyone" }).handle(() => Effect.succeed("hi")) },
	},
];

const memoryKv = () => {
	const entries = new Map<string, string>();
	const kv: KvShape = {
		get: (key) => Effect.sync(() => Option.fromUndefinedOr(entries.get(key))),
		set: (key, value) => Effect.sync(() => void entries.set(key, value)),
		delete: (key) => Effect.sync(() => void entries.delete(key)),
	};
	return { entries, layer: Layer.succeed(Kv, kv) };
};

const services = (kv: Layer.Layer<Kv>) =>
	Layer.mergeAll(kv, Layer.succeed(Crypt.Key, Redacted.make(Crypt.generateKey())));

describe("maintenance", () => {
	it("serves as usual while up, and 503 with Retry-After once down", async () => {
		const kv = memoryKv();
		await using app = serve({ routes }, services(kv.layer));
		expect((await app.fetch("/hello")).status).toBe(200);

		await Effect.runPromise(Effect.provide(setDown({ retry: 120 }), kv.layer));
		const json = await app.fetch("/hello");
		expect(json.status).toBe(503);
		expect(json.headers.get("retry-after")).toBe("120");
		expect(await json.json()).toMatchObject({ error: "ServiceUnavailable" });

		const page = await app.fetch("/hello", { headers: browser });
		expect(page.status).toBe(503);
		expect(await page.text()).toContain("Back soon");

		await Effect.runPromise(Effect.provide(setDown(undefined), kv.layer));
		expect(kv.entries.has(DOWN_KEY)).toBe(false);
		expect((await app.fetch("/hello")).status).toBe(200);
	});

	it("shows the App's _503", async () => {
		const kv = memoryKv();
		const page: ManifestErrorPage = {
			status: 503,
			file: "app/routes/_503.ts",
			module: {
				default: Endpoint.get({ access: "anyone" }).handle(() =>
					Effect.succeed(html`<h1>Upgrading</h1>`),
				),
			},
		};
		await using app = serve({ routes, errorPages: [page] }, services(kv.layer));
		await Effect.runPromise(Effect.provide(setDown({}), kv.layer));
		const answer = await app.fetch("/hello", { headers: browser });
		expect(answer.status).toBe(503);
		expect(answer.headers.get("retry-after")).toBeNull();
		expect(await answer.text()).toContain("<h1>Upgrading</h1>");
	});

	it("keeps spacefn's own paths and /up up", async () => {
		const kv = memoryKv();
		await using app = serve({ routes }, services(kv.layer));
		await Effect.runPromise(Effect.provide(setDown({}), kv.layer));
		expect((await app.fetch("/up")).status).toBe(200);
		expect((await app.fetch("/__space/nothing")).status).toBe(404);
		expect((await app.fetch("/__space/rpc", { method: "POST" })).status).toBe(503);
	});

	it("lets a browser in with ?secret=, by a cookie for this downtime only", async () => {
		const kv = memoryKv();
		await using app = serve({ routes }, services(kv.layer));
		await Effect.runPromise(Effect.provide(setDown({ secret: "s3cret" }), kv.layer));
		expect((await app.fetch("/hello?secret=wrong")).status).toBe(503);

		const entered = await app.fetch("/hello?secret=s3cret&x=1");
		expect(entered.status).toBe(302);
		expect(entered.headers.get("location")).toBe("/hello?x=1");
		const cookie = entered.headers.get("set-cookie")!;
		expect(cookie).toContain(`${BYPASS_COOKIE}=`);
		expect(cookie).toContain("HttpOnly");
		const pair = cookie.split(";")[0]!;
		expect((await app.fetch("/hello", { headers: { cookie: pair } })).status).toBe(200);

		// A new downtime: the old cookie no longer lets it in.
		await new Promise((resolve) => setTimeout(resolve, 2));
		await Effect.runPromise(Effect.provide(setDown({ secret: "s3cret" }), kv.layer));
		expect((await app.fetch("/hello", { headers: { cookie: pair } })).status).toBe(503);
	});
});
