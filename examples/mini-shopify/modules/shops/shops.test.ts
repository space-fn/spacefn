import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Layer } from "effect";
import { memoryServices, testApp, testDb, testEnv } from "spacefn/testing";
import { describe, expect, it } from "vitest";

import Env from "#configs/env.ts";
import PlatformDb from "#space/db/platform.ts";
import { manifest } from "#space/manifest.ts";

import { localHost } from "./host.ts";
import { ShopDatabases } from "./shops.ts";

/** The app in memory, with each shop's database a file in a fresh folder. */
const app = () => {
	const dir = mkdtempSync(join(tmpdir(), "mini-shopify-"));
	const services = Layer.mergeAll(
		memoryServices,
		Env.layer.pipe(Layer.provide(testEnv({}))),
		testDb(PlatformDb),
		localHost(dir),
	);
	const shops = testApp(manifest, Layer.provideMerge(ShopDatabases.layer, services));
	/** A page's query or command, as the browser calls it; the answer's text. */
	const call = async (tag: string, payload: unknown) =>
		(
			await shops.fetch("/__space/rpc", {
				method: "POST",
				headers: { origin: "http://app.test", "content-type": "application/ndjson" },
				body: `${JSON.stringify({ _tag: "Request", id: "1", tag, payload, headers: [] })}\n`,
			})
		).text();
	const page = async (path: string) => (await shops.fetch(path)).text();
	return { dir, shops, call, page };
};

describe("shops", () => {
	it("gives each shop its own database", async () => {
		const { dir, shops, call, page } = app();
		await using _ = shops;
		expect(await call("shops/CreateShop", { slug: "acme", name: "Acme" })).toContain('"Success"');
		await call("shops/CreateShop", { slug: "globex", name: "Globex" });

		await call("catalog/AddProduct", { shop: "acme", name: "Mug", price: 1250, stock: 2 });
		const acme = await page("/s/acme");
		expect(acme).toContain("<h1>Acme</h1>");
		expect(acme).toContain("<td>$12.50</td>");
		expect(await page("/s/globex")).not.toContain("Mug");
		expect(await page("/")).toContain('<a href="/s/globex">Globex</a>');
		// Opened, and migrated, by the first call on each shop.
		expect(existsSync(join(dir, "shop-acme.db"))).toBe(true);
		expect(existsSync(join(dir, "shop-globex.db"))).toBe(true);
	});

	it("sells from stock, and refuses a taken address or a shop that isn't there", async () => {
		const { shops, call, page } = app();
		await using _ = shops;
		await call("shops/CreateShop", { slug: "acme", name: "Acme" });
		await call("catalog/AddProduct", { shop: "acme", name: "Mug", price: 1200, stock: 1 });
		await call("catalog/SellProduct", { shop: "acme", id: 1 });
		await call("catalog/SellProduct", { shop: "acme", id: 1 });
		expect(await page("/s/acme")).toContain("<td>0 left</td>");

		expect(await call("shops/CreateShop", { slug: "acme", name: "Again" })).toContain(
			'"_tag":"Refused"',
		);
		expect(await call("shops/CreateShop", { slug: "No!", name: "Bad" })).not.toContain('"Success"');
		expect((await shops.fetch("/s/nope")).status).toBe(404);
	});
});
